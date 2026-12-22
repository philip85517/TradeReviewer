import { preload } from 'react-dom';
import { headers } from 'next/headers';
import { TradingLibraryHost } from '../components/simulation-library/host';
import {LiveWorkspace} from './live-workspace';
import {getDemoReplayFrame} from '../lib/demo/server-replay-provider';
import {fullLibraryEntry} from '../components/home/full-library';
import {readLiveBrowse} from '../components/library/live-browse-url';
import {readTradesRoute, serializeTradesSearchParams} from './trades-url';

async function isDocumentNavigation() {
 let request;
 try { request = await headers(); } catch { return false; }
 if (request.get('sec-fetch-dest') !== 'document' || request.get('sec-fetch-mode') !== 'navigate') return false;
 if (request.has('rsc') || request.get('accept')?.includes('text/x-component')) return false;
 return !['next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch', 'purpose', 'sec-purpose', 'x-moz']
  .some(name => request.has(name));
}

export default async function Trades({searchParams}:{searchParams?:Promise<Record<string,string|string[]|undefined>>}){
 const params = await searchParams ?? {};
 const route = readTradesRoute(params);
 if (route.kind === 'simulation') return <TradingLibraryHost initialSearch={serializeTradesSearchParams(params)} />;
 const source = fullLibraryEntry(params);
 const { browse, reportCurrency, notice } = readLiveBrowse(params);
 const strategyReview = route.kind === "workspace" && route.view === "library" && !source.holdingReview &&
  typeof params.strategyReview === "string" && typeof params.strategyVersion === "string"
  ? { episodeId: params.strategyReview, versionId: params.strategyVersion } : undefined;
 const entry = { ...source, strategyReview, browse, reportCurrency, notice: [source.notice, notice].filter(Boolean).join('；') };
 const keys = Object.keys(params);
 const defaultList = !keys.length || (keys.length === 1 && params.mode === 'stocks');
 if (defaultList && await isDocumentNavigation()) {
  preload('/api/trading-room/fx', { as: 'fetch', crossOrigin: 'anonymous' });
 }
 const initialView = route.kind === 'workspace' && route.view !== 'library' ? route.view : undefined;
 return <LiveWorkspace initialFrame={getDemoReplayFrame()} showDemo={false} formalSimulationEntry initialView={initialView} homeLibraryEntry={entry}/>;
}
