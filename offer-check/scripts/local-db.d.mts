export const LOCAL_URL: string;
export function startLocalDb(options?: { dir?: string; port?: number }): Promise<{ stop(): Promise<void> }>;
