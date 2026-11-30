import { createApp } from "./app";

export default createApp((page, href) =>
  new HTMLRewriter()
    .on('link[rel="manifest"]', {
      element(element) {
        element.setAttribute("href", href);
      },
    })
    .transform(page),
);
