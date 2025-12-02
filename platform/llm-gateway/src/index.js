import { connect, StringCodec } from 'nats';
const sc = StringCodec();
export class MessageBus {
    nc = null;
    async connect(url = 'nats://localhost:4222') {
        this.nc = await connect({ servers: url });
        console.log('✓ NATS connected');
    }
    async publish(subject, data) {
        if (!this.nc)
            throw new Error('Not connected');
        this.nc.publish(subject, sc.encode(JSON.stringify(data)));
    }
    subscribe(subject, handler) {
        if (!this.nc)
            throw new Error('Not connected');
        const sub = this.nc.subscribe(subject);
        (async () => {
            for await (const msg of sub) {
                const data = JSON.parse(sc.decode(msg.data));
                await handler(data);
            }
        })();
        return sub;
    }
    async request(subject, data, timeout = 5000) {
        if (!this.nc)
            throw new Error('Not connected');
        const response = await this.nc.request(subject, sc.encode(JSON.stringify(data)), { timeout });
        return JSON.parse(sc.decode(response.data));
    }
    async close() {
        if (this.nc) {
            await this.nc.drain();
            this.nc = null;
        }
    }
}
