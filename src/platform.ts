// 只描述应用用到的绑定能力；Worker 可以直接传入 D1、KV 和 ASSETS。
export interface QueryResult<T> {
  results: T[];
  meta: { changes: number };
}

export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<QueryResult<T>>;
  run<T = Record<string, unknown>>(): Promise<QueryResult<T>>;
}

export interface Database {
  prepare(sql: string): Statement;
  batch<T = unknown>(statements: Statement[]): Promise<QueryResult<T>[]>;
}

export interface AudioCache {
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: ArrayBuffer): Promise<void>;
}

export interface Assets {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: Database;
  ASSETS: Assets;
  AUDIO: AudioCache;
  ADMIN_TOKEN: string;
  AZURE_TTS_KEY: string;
  AZURE_TTS_REGION: string;
}
