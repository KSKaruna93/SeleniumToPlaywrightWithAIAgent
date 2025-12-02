import { Subscription } from 'nats';
export declare class MessageBus {
    private nc;
    connect(url?: string): Promise<void>;
    publish(subject: string, data: any): Promise<void>;
    subscribe(subject: string, handler: (data: any) => Promise<void>): Subscription;
    request(subject: string, data: any, timeout?: number): Promise<any>;
    close(): Promise<void>;
}
