// Include the initial homepage styles in the server response, before hydration.
import '../components/homepage-preview/metric-cards.css';
import '../components/homepage-preview/performance-chart.css';
import '../components/homepage-preview/period-selector.css';
import '../components/homepage-preview/complete-mock/history.css';
import '../components/homepage-preview/complete-mock/contribution.css';
import '../components/homepage-preview/full-contribution.css';
import '../components/homepage-preview/homepage-preview.css';
import '../components/homepage-preview/complete-mock/full-mock.css';
import '../components/homepage-preview/business-pairing-confirmation.css';
import {FullHomepage} from '../components/homepage-preview/full-homepage';
import {firstFullReadScript} from '../lib/home/first-full-read';
// The embedded Shanghai business day is request-time data, never a static export.
export const dynamic='force-dynamic';
export default function Home(){const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);return <><script dangerouslySetInnerHTML={{__html:firstFullReadScript(day)}}/><FullHomepage/></>;}
