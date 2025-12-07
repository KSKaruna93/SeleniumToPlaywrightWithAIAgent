import { MessageBus } from '@agentic-marketplace/message-bus';
import { AgentRegistry } from '@agentic-marketplace/registry';
import { BundleAgent } from '@agentic-marketplace/bundle-agent';
import { CoordinatorAgent } from '@agentic-marketplace/coordinator-agent';
import { resolve } from 'path';

async function main() {
  console.log('🚀 Starting Performance Optimizer...\n');

  const bus = new MessageBus();
  const registry = new AgentRegistry(bus);
  let bundleAgent: BundleAgent | null = null;
  let coordinatorAgent: CoordinatorAgent | null = null;

  try {
    // 1. Connect to NATS
    await bus.connect();

    // 2. Start registry
    await registry.start();

    // 3. Start agents (they auto-register)
    bundleAgent = new BundleAgent('bundle-agent', bus);
    coordinatorAgent = new CoordinatorAgent('coordinator-agent', bus);

    await bundleAgent.start();
    await coordinatorAgent.start();

    // 4. Wait for registration
    console.log('\n⏳ Waiting for agents to register...');
    await new Promise(resolve => setTimeout(resolve, 1000));

    // 5. Discover agents by capability
    console.log('\n🔍 Discovering agents...');
    const optimizerAgents = registry.discover({ capability: 'bundle-optimization' });
    const analysisAgents = registry.discover({ capability: 'bundle-analysis' });
    
    console.log('\nAvailable Agents:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━');
    registry.listAgents().forEach(agent => {
      console.log(`\n📦 ${agent.name} (${agent.version}) - ${agent.status}`);
      console.log(`   ${agent.description}`);
      console.log(`   Capabilities: ${agent.capabilities.map(c => c.name).join(', ')}`);
      if (agent.mcpServers && agent.mcpServers.length > 0) {
        console.log(`   MCP Servers: ${agent.mcpServers.join(', ')}`);
      }
    });

    // 6. Get the bundle path
    const bundlePath = process.argv[2] || '../../examples/test-bundle.js';
    const absolutePath = resolve(bundlePath);

    console.log(`\n📊 Analyzing bundle: ${bundlePath}\n`);

    // 7. Find the optimizer agent dynamically
    if (optimizerAgents.length === 0) {
      throw new Error('No bundle optimizer agent found');
    }

    const optimizer = optimizerAgents[0];
    console.log(`Using agent: ${optimizer.name}\n`);

    // 8. Send optimization request
    const startTime = Date.now();
    
    const requestId = `cli-${Date.now()}`;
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

      bus.publish(`agent.${optimizer.name}`, {
        from: 'cli',
        to: optimizer.name,
        task: 'optimize',
        payload: { path: absolutePath },
        requestId
      });
    });

    const duration = Date.now() - startTime;

    // 9. Display results
    console.log('\n✅ Optimization Report:');
    console.log((result as any).summary);
    console.log(`\n⏱  Total time: ${duration}ms\n`);

  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  } finally {
    // Cleanup
    await registry.stop();
    await bundleAgent?.stop();
    await coordinatorAgent?.stop();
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