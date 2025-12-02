import { connect, NatsConnection, Subscription, StringCodec } from 'nats';

const sc = StringCodec();

export class MessageBus {
  private nc: NatsConnection | null = null;

  async connect(url: string = 'nats://localhost:4222'): Promise<void> {
    this.nc = await connect({ servers: url });
    console.log('✓ NATS connected');
  }

  async publish(subject: string, data: any): Promise<void> {
    if (!this.nc) throw new Error('Not connected');
    this.nc.publish(subject, sc.encode(JSON.stringify(data)));
  }

  subscribe(subject: string, handler: (data: any) => Promise<void> | void): Subscription {
    if (!this.nc) throw new Error('Not connected');
    
    const sub = this.nc.subscribe(subject);
    
    (async () => {
      for await (const msg of sub) {
        try {
          const data = JSON.parse(sc.decode(msg.data));
          await handler(data);
        } catch (error) {
          console.error(`Error handling message on ${subject}:`, error);
        }
      }
    })();
    
    return sub;
  }

  async request(subject: string, data: any, timeout: number = 5000): Promise<any> {
    if (!this.nc) throw new Error('Not connected');
    
    const response = await this.nc.request(
      subject,
      sc.encode(JSON.stringify(data)),
      { timeout }
    );
    
    return JSON.parse(sc.decode(response.data));
  }

  async close(): Promise<void> {
    if (this.nc) {
      await this.nc.drain();
      this.nc = null;
    }
  }
}