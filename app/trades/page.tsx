import { preload } from 'react-dom';
import { headers } from 'next/headers';
import { TradingLibraryHost } from '../components/trading-library/host';
import {LiveWorkspace} from './live-workspace';
import {getDemoReplayFrame} from '../lib/demo/server-replay-provider';
import {fullLibraryEntry} from '../components/homepage-preview/full-library';
import {readLiveBrowse} from '../components/library/live-browse-url';

type FormalWorkspaceView = 'insights' | 'data' | 'settings';

function readFormalWorkspaceView(value: string | string[] | undefined): FormalWorkspaceView | undefined {
 if (typeof value !== 'string') return undefined;
 return value === 'insights' || value === 'data' || value === 'settings' ? value : undefined;
}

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
 if (params.view === 'simulation') return <TradingLibraryHost initialSearch={new URLSearchParams(Object.entries(params).flatMap(([key, value]) => typeof value === 'string' ? [[key, value]] : [])).toString()} />;
 const source = fullLibraryEntry(params);
 const { browse, reportCurrency, notice } = readLiveBrowse(params);
 const entry = { ...source, browse, reportCurrency, notice: [source.notice, notice].filter(Boolean).join('；') };
 const keys = Object.keys(params);
 const defaultList = !keys.length || (keys.length === 1 && params.mode === 'stocks');
 if (defaultList && await isDocumentNavigation()) {
  preload('/api/trading-room/fx', { as: 'fetch', crossOrigin: 'anonymous' });
 }
 return <LiveWorkspace initialFrame={getDemoReplayFrame()} showDemo={false} formalSimulationEntry initialView={readFormalWorkspaceView(params.view)} homeLibraryEntry={entry}/>;
}
