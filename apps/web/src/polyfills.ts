// stellar-sdk and the confidential-token SDK use Node's Buffer.
import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
