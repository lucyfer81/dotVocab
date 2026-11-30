import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Database, QueryResult, Statement } from "../platform";

// Node 22 的 node:sqlite 把 ?NNN 当作命名参数。保留 D1 的位置语义：
// 只转换真正的占位符，跳过 SQL 字符串、带引号的标识符和注释。
const SQL_TOKENS = /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\?(\d*)/g;

function positionalQuery(sql: string) {
  const indexes: number[] = [];
  let count = 0;
  const text = sql.replace(SQL_TOKENS, (token, position: string | undefined) => {
    if (position === undefined) return token;
    const index = position === "" ? count + 1 : Number(position);
    if (!Number.isSafeInteger(index) || index < 1) throw new RangeError(`无效 SQL 参数：${token}`);
    count = Math.max(count, index);
    indexes.push(index - 1);
    return "?";
  });
  return { text, count, indexes };
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === null || typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return Number(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError("不支持的 SQLite 绑定值");
}

class SqliteStatement implements Statement {
  readonly connection: DatabaseSync;
  private readonly query: ReturnType<typeof positionalQuery>;
  private readonly values: SQLInputValue[];

  constructor(connection: DatabaseSync, query: ReturnType<typeof positionalQuery>, values: SQLInputValue[] = []) {
    this.connection = connection;
    this.query = query;
    this.values = values;
  }

  bind(...values: unknown[]) {
    return new SqliteStatement(this.connection, this.query, values.map(toSqlValue));
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return this.execute<T>().results[0] ?? null;
  }

  async all<T = Record<string, unknown>>() {
    return this.execute<T>();
  }

  async run<T = Record<string, unknown>>() {
    return this.execute<T>();
  }

  execute<T>(): QueryResult<T> {
    if (this.values.length !== this.query.count) throw new RangeError("SQLite 绑定参数数量不匹配");
    const stmt = this.connection.prepare(this.query.text);
    const values = this.query.indexes.map((index) => this.values[index]);
    const before = this.connection.prepare("SELECT total_changes() AS total").get()!.total;
    // 完整读取 RETURNING，让写入语句在事务提交前执行到底。
    const results = stmt.all(...values).map((row) => ({ ...row })) as T[];
    const { total, changes } = this.connection
      .prepare("SELECT total_changes() AS total, changes() AS changes").get()!;
    // changes() 在 SELECT 后仍保留前一次写入的值；总数没变时本语句改了零行。
    return { results, meta: { changes: total === before ? 0 : Number(changes) } };
  }
}

export class SqliteDatabase implements Database {
  readonly connection: DatabaseSync;

  constructor(path: string) {
    this.connection = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    try {
      this.connection.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  prepare(sql: string): Statement {
    return new SqliteStatement(this.connection, positionalQuery(sql));
  }

  async batch<T = unknown>(statements: Statement[]): Promise<QueryResult<T>[]> {
    return this.transaction(() => statements.map((statement) => {
      if (!(statement instanceof SqliteStatement) || statement.connection !== this.connection) {
        throw new TypeError("批次语句必须使用同一 SQLite 连接");
      }
      return statement.execute<T>();
    }));
  }

  // 同步执行完整事务，期间不会让其他 HTTP 请求共用这条连接。
  transaction<T>(work: () => T): T {
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.connection.isTransaction) this.connection.exec("ROLLBACK");
      throw error;
    }
  }
}
