// Browser stub for 'crypto' module - use Web Crypto API
const stub = {};
export default stub;
export const randomBytes = (size: number) => {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return {
    toString: (encoding: string) => {
      if (encoding === 'hex') {
        return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
      }
      return btoa(String.fromCharCode(...bytes));
    }
  };
};
