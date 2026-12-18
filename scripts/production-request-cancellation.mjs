import {AsyncLocalStorage} from 'node:async_hooks';

export async function startAbortableProductionServer(handler,startServer) {
  if (!handler || typeof handler !== 'object' || typeof handler.fetch !== 'function') throw new TypeError('Unsupported production handler');
  const original=handler.fetch;
  const context=new AsyncLocalStorage();
  const wrapped=function(request,...args) {
    const state=context.getStore();
    if (!state) return original.call(this,request,...args);
    const scopedRequest=new Request(request,{signal:AbortSignal.any([request.signal,state.signal]),duplex:'half'});
    // Node's Request signal uses a weakly held controller; retain the Request until response completion.
    if (!state.signal.aborted) state.request=scopedRequest;
    const result=original.call(this,scopedRequest,...args);
    return Promise.resolve(result).then(response=>{
      if (state.disconnected && state.signal.aborted && (state.res.destroyed || state.closed)) {
        if (response.body) {
          if (response.body.locked) throw new TypeError('Cannot cancel locked disconnected response body');
          const cancellation=response.body.cancel();
          Promise.resolve(cancellation).catch(error=>console.error('Server error: failed to cancel disconnected response body',error));
        }
        return new Response(null,{status:204});
      }
      return response;
    });
  };
  handler.fetch=wrapped;
  let result;
  try {
    result=await startServer();
    const server=result?.server;
    const listeners=server?.listeners?.('request');
    if (!server || !Array.isArray(listeners) || listeners.length!==1 || typeof listeners[0]!=='function') throw new Error('Unsupported production server request listener');
    const listener=listeners[0];
    server.removeListener('request',listener);
    server.on('request',function(req,res) {
      const controller=new AbortController();
      const state={signal:controller.signal,res,disconnected:false,closed:false};
      const cleanup=()=>{req.removeListener('aborted',abort); res.removeListener('close',closed); res.removeListener('finish',cleanup); state.request=undefined;};
      const abort=()=>{state.disconnected=true; controller.abort(); cleanup();};
      const closed=()=>{state.closed=true; if (!res.writableFinished) abort(); else cleanup();};
      req.once('aborted',abort); res.once('close',closed); res.once('finish',cleanup);
      return context.run(state,()=>listener.call(this,req,res));
    });
    server.once('close',()=>{if(handler.fetch===wrapped) handler.fetch=original;});
    return result;
  } catch(error) {
    if(handler.fetch===wrapped) handler.fetch=original;
    if(result?.server?.close) await new Promise(resolve=>result.server.close(()=>resolve()));
    throw error;
  }
}
