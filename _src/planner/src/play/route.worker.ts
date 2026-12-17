import { handleRouteRequest, type RouteRequest } from './route';

self.onmessage = (e: MessageEvent<RouteRequest>) => {
  self.postMessage(handleRouteRequest(e.data));
};
