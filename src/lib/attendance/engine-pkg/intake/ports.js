/* eslint-disable */
export {};
/*
 * ingestPunches lives in ./ingest.ts with this signature (shared by webhook, SOAP pollers, manual import, mobile):
 *
 *   export interface IngestContext {
 *     tenantId: string;
 *     integration: BiometricIntegrationRow | null;   // null only for MOBILE
 *     source: PunchSource;
 *     deliveryId: string | null;
 *     now?: Date;                                    // injectable clock for tests
 *   }
 *   export async function ingestPunches(
 *     store: IntakeStore, ctx: IngestContext, recs: IngestInput[],
 *     inTx?: (tx: IntakeTx, stats: IngestStats) => Promise<void>,
 *   ): Promise<IngestStats & { insertedRows: RawPunchRow[]; recompute: RecomputeJob[] }>;
 */
