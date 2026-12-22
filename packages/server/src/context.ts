import type { Asset } from '@stellar/stellar-sdk';
import type { SandboxConfig } from './config.ts';
import type { Chain } from './chain/types.ts';
import type { Jwt } from './jwt.ts';
import type { Processor } from './processor.ts';
import type { Sep45Verifier } from './sep45.ts';
import type { Settlement } from './settlement/types.ts';
import type { SandboxKeys } from './keys.ts';
import type { Recorder } from './recorder.ts';
import type { Sessions } from './sessions.ts';
import type { Store } from './store/index.ts';

export interface SbxInfo {
  code: 'SBX';
  issuer: string;
  asset: Asset;
  /** SEP-38 Asset Identification Format: stellar:SBX:G... */
  id: string;
  /** Stellar Asset Contract address for SBX. */
  contractId: string;
}

export interface Ctx {
  config: SandboxConfig;
  store: Store;
  keys: SandboxKeys;
  chain: Chain;
  sessions: Sessions;
  recorder: Recorder;
  jwt: Jwt;
  sbx: SbxInfo;
  /** SEP-45 web auth contract, when one is deployed (testnet) or simulated (offline). */
  webAuthContractId: string;
  settlement: Settlement;
  /** Present when SEP-45 can be verified (testnet RPC, or injected in tests). */
  sep45Verifier?: Sep45Verifier;
  /** Set right after the context is built (the processor needs the context). */
  processor: Processor;
}
