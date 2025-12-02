import { MessageBus } from '@agentic-marketplace/message-bus';
import { BundleAgent } from '@agentic-marketplace/bundle-agent';
import { CoordinatorAgent } from '@agentic-marketplace/coordinator-agent';
import { resolve } from 'path';

async function main() {
  console.log('🚀 Starting Performance Optimizer...\n');

  const bus = new MessageBus();
  let bundleAgent: BundleAgent | null = null;
  let coordinatorAgent: CoordinatorAgent | null = null;

  try {
    // 1. Connect to NATS
    await bus.connect();

    // 2. Start agents
    bundleAgent = new BundleAgent('bundle-agent', bus);
    coordinatorAgent = new CoordinatorAgent('coordinator-agent', bus);

    await bundleAgent.start();
    await coordinatorAgent.start();

    // Give agents time to fully subscribe
    console.log('\n⏳ Waiting for agents to be ready...');
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 3. Get the bundle path
    const bundlePath = process.argv[2] || './examples/test-bundle.js';
    const absolutePath = resolve(bundlePath);

    console.log(`\n📊 Analyzing bundle: ${bundlePath}\n`);

    // 4. Send optimization request to coordinator
    const startTime = Date.now();
    
    const requestId = `cli-${Date.now()}`;
    console.log(`[CLI] Sending request with ID: ${requestId}`);
    
    // Use the sendMessage pattern instead of direct request
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('TIMEOUT: No response from coordinator'));
      }, 15000);

      bus.subscribe(`response.${requestId}`, (response) => {
        clearTimeout(timeout);
        if (response.success) {
          resolve(response.data);
        } else {
          reject(new Error(response.error));
        }
      });

      bus.publish('agent.coordinator-agent', {
        from: 'cli',
        to: 'coordinator-agent',
        task: 'optimize',
        payload: { path: absolutePath },
        requestId
      });
    });

    const duration = Date.now() - startTime;

    // 5. Display results
    console.log('\n✅ Optimization Report:');
    console.log((result as any).summary as string);
    console.log(`\n⏱  Total time: ${duration}ms\n`);

  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  } finally {
    // Cleanup
    await bus.close();
    process.exit(0);
  }
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n\n👋 Shutting down gracefully...');
  process.exit(0);
});

main();