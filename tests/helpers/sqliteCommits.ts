import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';

const nativeExec = DatabaseSync.prototype.exec;
const probes = new Set<{ phase:'before'|'after'; call:(sql:string, db:DatabaseSync) => void }>();
let active: typeof DatabaseSync.prototype.exec | undefined;
let restore: (() => void) | undefined;

/** Observe or fault the real commit boundary without replacing the engine. */
export function spySqliteCommits(phase:'before'|'after' = 'before') {
  if (DatabaseSync.prototype.exec !== active) {
    probes.clear();
    const spy=vi.spyOn(DatabaseSync.prototype,'exec').mockImplementation(function(this:DatabaseSync,sql:string) {
      if (sql==='COMMIT') for (const probe of probes) if (probe.phase==='before') probe.call(sql,this);
      nativeExec.call(this,sql);
      if (sql==='COMMIT') for (const probe of probes) if (probe.phase==='after') probe.call(sql,this);
    });
    active=spy; restore=()=>spy.mockRestore();
  }
  const call=vi.fn<(sql:string, db:DatabaseSync)=>void>();
  const probe={phase,call}; probes.add(probe);
  call.mockRestore=()=>{probes.delete(probe);if(!probes.size)restore?.();};
  return call;
}
