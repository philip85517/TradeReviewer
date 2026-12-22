'use client';
import { lazy, Suspense, useMemo } from 'react';
import { SimulationLibrary } from './simulation-library';
import { createHttpLibraryReadPort } from '../../lib/library-read-model/http-read-port';
import { decodePreviewLocation } from '../../lib/simulation-library/preview-url';

const PairReplay = lazy(() => import('./pair-replay'));
const currentDate = () => new Date();

export function TradingLibraryHost({ initialSearch }: { initialSearch: string }) {
 const port = useMemo(() => createHttpLibraryReadPort('/api/trading-library'), []);
 const location = decodePreviewLocation(initialSearch);
 const params = new URLSearchParams(initialSearch);
 if (!params.has('from') && !params.has('to')) { location.query.from = ''; location.query.to = ''; }
 return <SimulationLibrary port={port} initialLocation={location} returnPath="/trades" liveHref="/trades" dateNow={currentDate}
   renderReplay={(selection, close) => <Suspense fallback={<div role="status">正在打开回放… <button onClick={close}>返回练习详情</button></div>}>
     <PairReplay {...selection} onClose={close} />
   </Suspense>} />;
}
