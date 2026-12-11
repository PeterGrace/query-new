// Browser stub for 'path' module
const stub = {};
export default stub;
export const join = (...args: string[]) => args.join('/');
export const resolve = (...args: string[]) => args.join('/');
export const dirname = (path: string) => path.split('/').slice(0, -1).join('/');
export const basename = (path: string) => path.split('/').pop() || '';
