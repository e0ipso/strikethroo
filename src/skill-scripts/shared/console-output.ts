/** Line prefixes shared by the human-readable skill scripts. */
export const printError = (message: string): void => console.error(`ERROR: ${message}`);
export const printSuccess = (message: string): void => console.log(`✓ ${message}`);
export const printWarning = (message: string): void => console.log(`⚠ ${message}`);
