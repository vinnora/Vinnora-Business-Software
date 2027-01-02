export const redirect = (to: string) => {
  throw new Error(`redirect ${to}`);
};
export const notFound = () => {
  throw new Error('not found');
};
export const RedirectType = { push: 'push', replace: 'replace' } as const;
