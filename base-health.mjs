import http from 'node:http';

// Deployment-specific loopback ports are configured at runtime, never committed.
function configuredPort(value) {
  if (!value || !/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : undefined;
}

// Only the local health endpoints are permitted. No arbitrary URL,
// credential forwarding, redirects, writes or raw response disclosure.
function probe(port, timeout = 1500) {
  return new Promise(resolve => {
    let done = false;
    const finish = value => { if (!done) { done = true; clearTimeout(timer); resolve(value); } };
    const req = http.get({hostname:'127.0.0.1', port, path:'/health',
      headers:{Accept:'application/json'}, agent:false}, res => {
      if (res.statusCode !== 200) { res.destroy(); return finish('unavailable'); }
      if (!/^application\/json(?:;|$)/i.test(res.headers['content-type'] || '')) {
        res.destroy(); return finish('unavailable');
      }
      let length = 0;
      const chunks = [];
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 8192) { res.destroy(); finish('unavailable'); }
        else chunks.push(chunk);
      });
      res.on('error', () => finish('unavailable'));
      res.on('aborted', () => finish('unavailable'));
      res.on('end', () => {
        try {
          const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
          finish(data && data.status === 'ok' ? 'healthy' : 'unavailable');
        } catch { finish('unavailable'); }
      });
    });
    const timer=setTimeout(() => { req.destroy(); finish('unavailable'); }, timeout);
    req.on('error', () => finish('unavailable'));
  });
}

export function createBaseHealth({controlPort,memoryPort}={}) {
  for (const port of [controlPort,memoryPort]) {
    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error('Invalid loopback port');
  }
  return async () => {
    const [control,memory]=await Promise.all([controlPort === undefined ? 'unavailable' : probe(controlPort),memoryPort === undefined ? 'unavailable' : probe(memoryPort)]);
    return {service:'BASE',mode:'read-only health integration',
      status:control==='healthy'&&memory==='healthy'?'healthy':'degraded',
      services:{control,memory}};
  };
}
export const baseHealth=createBaseHealth({
  controlPort:configuredPort(process.env.GNIST_BASE_CONTROL_PORT),
  memoryPort:configuredPort(process.env.GNIST_BASE_MEMORY_PORT)
});
