import { isDeepStrictEqual } from 'node:util';
import type { GraphStore } from '../core/ports.ts';
import type { GraphNode, GraphChain, CoverageEntry, SessionCheckpoint, NotesSource, Position } from '../core/contracts.ts';

export interface AccountGraphState {
 nodes: GraphNode[]; chains: GraphChain[]; coverage: CoverageEntry[];
 checkpoints: SessionCheckpoint[]; sources: NotesSource[]; positions: Record<string, Position>;
}
export function createAccountGraph(initial: Partial<AccountGraphState> = {}) {
 let state: AccountGraphState = structuredClone({nodes:[],chains:[],coverage:[],checkpoints:[],sources:[],positions:{},...initial});
 let dirty=false;
 const copy=<T>(value:T):T=>structuredClone(value);
 const store: GraphStore = {
  readNodes:()=>copy(state.nodes), readChains:()=>copy(state.chains),
  readCoverage:()=>copy(state.coverage), readCheckpoints:()=>copy(state.checkpoints),
  readSources:()=>copy(state.sources), readPositions:()=>copy(state.positions),
  appendNode(value){state.nodes.push(copy(value));dirty=true;},
  appendChain(value){state.chains.push(copy(value));dirty=true;},
  appendCoverage(value){state.coverage.push(copy(value));dirty=true;},
  appendCheckpoint(value){state.checkpoints.push(copy(value));dirty=true;},
  upsertSource(value){const i=state.sources.findIndex(s=>s.id===value.id);if(i<0)state.sources.push(copy(value));else state.sources[i]={...copy(value),extractions:state.sources[i]?.extractions};dirty=true;},
  deleteSources(ids){const before=state.sources.length;state.sources=state.sources.filter(s=>!ids.has(s.id));dirty ||=before!==state.sources.length;return before-state.sources.length;},
  appendSourceUsage(id,entry){const source=state.sources.find(s=>s.id===id);if(!source)return;if(source.extractions?.some(e=>e.startedAt===entry.startedAt))return;source.extractions=[...(source.extractions??[]),copy(entry)];dirty=true;},
  writePositions(value){state.positions=copy(value);dirty=true;},
  rewriteLedgers(next){if(next.nodes)state.nodes=copy(next.nodes);if(next.chains)state.chains=copy(next.chains);if(next.coverage)state.coverage=copy(next.coverage);if(next.checkpoints)state.checkpoints=copy(next.checkpoints);dirty=true;},
 };
 return {store,snapshot:()=>copy(state),isDirty:()=>dirty,replaceSnapshot(next: AccountGraphState, pending: boolean){state=copy(next);dirty=pending;}};
}

// Ledger rows may share a node or chain ID. Compare whole rows so independent
// assertions and their original provenance survive a concurrent append.
function rowKey(value: unknown): string {
 return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
  : item);
}

function addedRows<T>(base: T[], local: T[]) {
 const known = new Set(base.map(rowKey));
 return local.filter(row => !known.has(rowKey(row)));
}

function mergeRows<T>(base: T[], local: T[], latest: T[]) {
 const removed = new Set(addedRows(local, base).map(rowKey));
 const result = latest.filter(row => !removed.has(rowKey(row)));
 const seen = new Set(result.map(rowKey));
 for (const row of addedRows(base, local)) {
  const key = rowKey(row);
  if (!seen.has(key)) { result.push(row); seen.add(key); }
 }
 return result;
}

export function rebaseAccountGraph(base: AccountGraphState, local: AccountGraphState, latest: AccountGraphState): AccountGraphState {
 const nodes = mergeRows(base.nodes, local.nodes, latest.nodes);
 const liveIds = new Set(latest.nodes.map(node => node.id));
 const originalIds = new Set(base.nodes.map(node => node.id));
 const deletedNode = (id: string) => originalIds.has(id) && !liveIds.has(id);
 const originalSources = new Map(base.sources.map(source => [source.id, source]));
 const latestSources = new Map(latest.sources.map(source => [source.id, source]));
 const removedSource = (id: string) => originalSources.has(id) && !latestSources.has(id);
 const newNodes = addedRows(base.nodes, local.nodes);
 const newChains = addedRows(base.chains, local.chains);
 if (newNodes.some(node => deletedNode(node.id) || node.provenance.some(point => removedSource(point.chatId))) ||
     newChains.some(chain => deletedNode(chain.conclusion) || chain.premises.some(deletedNode) ||
      chain.provenance.some(point => removedSource(point.chatId))) ||
     addedRows(base.checkpoints, local.checkpoints).some(checkpoint => removedSource(checkpoint.chatId))) {
  throw new Error('Account graph source or concept was removed during extraction');
 }
 const localSources = new Map(local.sources.map(source => [source.id, source]));
 for (const [id, before] of originalSources) {
  if (!localSources.has(id) && isDeepStrictEqual(before, latestSources.get(id))) latestSources.delete(id);
 }
 for (const [id, source] of localSources) {
  const before = originalSources.get(id);
  const saved = latestSources.get(id);
  if (isDeepStrictEqual(source, before)) continue;
  if (!saved && before) throw new Error('Account graph source was removed while saving');
  if (isDeepStrictEqual(before, saved) || !saved) latestSources.set(id, source);
  else {
   const extractions = mergeRows(before?.extractions ?? [], source.extractions ?? [], saved.extractions ?? []);
   const unique = new Map(extractions.map(entry => [entry.startedAt, entry]));
   latestSources.set(id, { ...saved, extractions: [...unique.values()] });
  }
 }
 const chains = mergeRows(base.chains, local.chains, latest.chains);
 const positions = { ...latest.positions };
 for (const id of new Set([...Object.keys(base.positions), ...Object.keys(local.positions)])) {
  const next = local.positions[id];
  if (isDeepStrictEqual(base.positions[id], next) || !isDeepStrictEqual(base.positions[id], latest.positions[id])) continue;
  if (next === undefined) delete positions[id];
  else if (!deletedNode(id)) positions[id] = next;
 }
 return {
  nodes, chains, positions,
  sources: [...latestSources.values()],
  coverage: mergeRows(base.coverage, local.coverage, latest.coverage),
  checkpoints: mergeRows(base.checkpoints, local.checkpoints, latest.checkpoints),
 };
}
