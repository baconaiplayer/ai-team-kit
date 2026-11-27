/**
 * office-hub：辦公室樓層管理（整棟大樓、所有專案共用，跑在工作主機上，資料放工作主機自己的資料庫）。
 *
 *   const hub = createHub({ store: new PgHubStore({ connectionString }), secret })
 *   await startHubServer({ hub, serviceKey, port: 8787 })
 *
 * 專案端驗樓層通行證：verifyFloorToken(token, HUB_FLOOR_SECRET, { project: '<代號>' })
 * 辦公室端：createHubClient＋resolveFloors（斷線退回最後一次記住的清單）。說明在 docs/office-hub.md。
 */
export { createHub } from './service'
export type { Hub, HubOptions, Viewer, ViewerFloor } from './service'
export { createHubHandler, startHubServer } from './http'
export type { HttpOptions } from './http'
export { MemoryHubStore } from './store/memory'
export { PgHubStore, applyHubMigrations, listHubMigrations, sqlForHubSchema, HUB_MIGRATIONS_DIR } from './store/pg'
export { HubError } from './store/types'
export type * from './store/types'
export * as hubRules from './rules'
export { signFloorToken, verifyFloorToken, hashPassword, verifyPassword, nextFloorNo, nextStyle, recordFailure, DEFAULT_STYLES } from './rules'
export type { FloorTokenClaims } from './rules'
export { buildImportFile, readSource, applyImport } from './importer'
export type { ImportConfig, ImportFile, SourceRows } from './importer'
export { createHubClient, resolveFloors, homeFloorDefault, CACHE_MAX_AGE_MS } from './client'
export type { HubFloor, FloorsResult, FloorCache, HubFetchOutcome } from './client'
