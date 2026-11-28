import { createServer } from 'node:http';
import { createApp } from './app.mjs';
import { loadSeedStore } from '../engine/seed.mjs';
import { LobbyService } from '../engine/service.mjs';

const port = Number(process.env.PORT ?? 8080);
const store = await loadSeedStore();
const service = new LobbyService(store);
const server = createServer(createApp(service));

server.listen(port, () => {
  console.log(`会客厅后端已启动：http://localhost:${port}`);
  console.log('案卷已从 fixtures 装载；身份通过 X-Actor-Kind / X-Actor-Id 请求头传递');
});
