/** Request headers and cookies for code that runs outside a request. Tests set headers here. */
export const requestHeaders = new Headers();
export const headers = async () => requestHeaders;
export const cookies = async () => ({ get: () => undefined, set() {}, delete() {}, getAll: () => [] });
