import {FullHomepage} from '../components/homepage-preview/full-homepage';
import {roomTodayKey} from '../lib/reviews/trading-room-scope';
import {firstFullReadScript} from '../lib/home/first-full-read';
// The embedded Shanghai business day is request-time data, never a static export.
export const dynamic='force-dynamic';
export default function Home(){const day=roomTodayKey();return <><script dangerouslySetInnerHTML={{__html:firstFullReadScript(day)}}/><FullHomepage/></>;}
