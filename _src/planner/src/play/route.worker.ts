import { solveRoute, type RouteRequest } from './route';

self.onmessage = (e: MessageEvent<RouteRequest>) => {
  self.postMessage(solveRoute(e.data));
};
