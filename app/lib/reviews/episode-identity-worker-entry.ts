import { createEpisodeIdentityProcessor } from './episode-identity-processor';
import type { EpisodeIdentityRequest } from './episode-identity-protocol';
const process = createEpisodeIdentityProcessor();
self.addEventListener('message', (event: MessageEvent<EpisodeIdentityRequest>) => self.postMessage(process(event.data)));
