// Where testnet links go, for the site, the CLI and the MCP server. Contracts: Stellar Lab, which
// shows the verified build. Transactions and accounts: Stellar Expert, which keeps all of testnet's history.
export const STELLAR_EXPERT = "https://stellar.expert/explorer/testnet";
export const txLink = (hash: string) => `${STELLAR_EXPERT}/tx/${hash}`;
export const accountLink = (id: string) => `${STELLAR_EXPERT}/account/${id}`;
export const contractLink = (id: string) => `https://lab.stellar.org/r/testnet/contract/${id}`;
/** Horizon's record of a transaction: plain JSON, kept since the last testnet reset. */
export const horizonTxLink = (hash: string) => `https://horizon-testnet.stellar.org/transactions/${hash}`;
