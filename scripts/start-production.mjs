import {startAbortableProductionServer} from './production-request-cancellation.mjs';
import {statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {buildStartEnvironment,buildVinextArguments} from './start-local.mjs';
import {resolveRuntimeConfig} from './runtime-config.mjs';
import {inspectDatabaseIdentity} from './runtime-database-identity.mjs';

function fetchRuntime(handler,request) {
  return handler.fetch(request,undefined,{waitUntil(promise){Promise.resolve(promise).catch(()=>{});},passThroughOnException(){}});
}

/** Resolve lazy SSR and API modules before accepting connections. No result is
 * synthesized here. An existing publication is checked on the serving
 * connection; an empty database can immediately serve recovery status. */
export async function initializeHomeRuntime(handler,origin='http://localhost') {
  for(const path of ['/home','/api/home/status?reader=full-home-v1&verify=publication']) {
    const response=await fetchRuntime(handler,new Request(new URL(path,origin)));
    if(!response.ok)throw new Error(`Production initialization ${path}: HTTP ${response.status}`);
    // SSR imports can occur while the response body is being streamed.
    await response.arrayBuffer();
  }
}

// Only the parent launcher can have started a sibling worker. Dotenv and
// buildStartEnvironment defaults applied inside this process are not evidence.
export async function waitForManagedLiveIndex(handler,inherited,runtime) {
  const {databasePath:path,databaseRole:role}=runtime;
  if(!role || inherited.TRADEREVIEW_LIBRARY_WORKER!=='1' ||
     inherited.TRADEREVIEW_DB_PATH!==path || inherited.TRADEREVIEW_DB_ROLE!==role ||
     inherited.TRADEREVIEW_MANAGED_DATABASE!==JSON.stringify({path,role}))return;
  const started=performance.now();
  const controller=new AbortController();
  let timer;
  const timeout=new Promise(resolveTimeout=>{
    timer=setTimeout(()=>{resolveTimeout('timeout');controller.abort();},4000);
  });
  async function poll() {
    while(!controller.signal.aborted && performance.now()-started<4000) {
      const request=new Request('http://localhost/api/storage/live-index',{signal:controller.signal});
      const response=await fetchRuntime(handler,request);
      if(!response.ok)return 'error';
      const {state}=await response.json();
      if(['ready','empty','failed'].includes(state))return state;
      if(!['missing','dirty','stale','running'].includes(state))return 'error';
      await new Promise(resolveWait=>setTimeout(resolveWait,100));
    }
    return 'timeout';
  }
  try {
    const state=await Promise.race([poll().catch(()=>'error'),timeout]);
    return {event:'live-index-startup',state,waitMs:Math.round(performance.now()-started)};
  } finally {
    clearTimeout(timer);
  }
}

export async function loadProductionEnvironment(root=process.cwd(),processEnv=process.env) {
  // Use the pinned vinext loader itself: its Next-compatible priority differs
  // from Vite's, and runtime database/environment choices must not change.
  const {loadDotenv}=await import(new URL('../config/dotenv.js',import.meta.resolve('vinext/server/prod-server')).href);
  loadDotenv({root,mode:'production',processEnv});
}

export async function startProduction(args=process.argv.slice(2)) {
  // The direct production entry does not accept the managed dev mode.
  if(args[0] === "--dev") throw new Error("Unsupported option: --dev");
  // Validate the command line without touching configuration for help.
  const preliminary=buildVinextArguments(args,{runtime:{hostname:'127.0.0.1',port:3333}});
  if(preliminary.includes('--help')){console.log('start-production [--hostname 127.0.0.1] [--port 3333]');return;}
  const inherited={...process.env};
  await loadProductionEnvironment();
  const runtime=resolveRuntimeConfig();
  const environment=buildStartEnvironment({runtime});
  const finalRuntime={...runtime,port:process.env.PORT ?? runtime.port,hostname:process.env.HOSTNAME ?? runtime.hostname};
  const canonical=buildVinextArguments(args,{runtime:finalRuntime});
  const {values}=parseArgs({args:canonical.slice(1),options:{port:{type:'string'},hostname:{type:'string'}}});
  const port=Number(values.port),host=values.hostname;
  if(!values.port?.trim() || !Number.isInteger(port) || port<1 || port>65535)throw new Error('Invalid production port');
  if(!host?.trim() || host.includes('\0') || host.startsWith('-'))throw new Error('Invalid production hostname');
  const identity=inspectDatabaseIdentity(runtime.databasePath,runtime.databasePathSource==='environment' && runtime.databaseRole!=='deployment');
  const marker=JSON.stringify({path:runtime.databasePath,role:runtime.databaseRole});
  if(inherited.TRADEREVIEW_MANAGED_DATABASE!==marker)console.log('[TradeReview database] '+JSON.stringify({role:runtime.databaseRole,pathSource:runtime.databasePathSource,...identity}));
  Object.assign(process.env,environment);
  const entry=resolve('dist/server/index.js');
  // Match vinext's import URL so the initialized handler is the one it serves.
  const handler=(await import(`${pathToFileURL(entry).href}?t=${statSync(entry).mtimeMs}`)).default;
  await initializeHomeRuntime(handler);
  const readiness=await waitForManagedLiveIndex(handler,inherited,runtime);
  if(readiness)console.log(JSON.stringify(readiness));
  const {startProdServer}=await import('vinext/server/prod-server');
  return startAbortableProductionServer(handler,()=>startProdServer({port,host,outDir:resolve('dist')}));
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  startProduction().catch(error=>{console.error(error);process.exitCode=1;});
}
