/**
 * CloudManager – Machine lifecycle management via TransportAdapter
 *
 * Delegates all operations to the daemon via RPC calls.
 * Status change subscriptions use daemon notifications.
 */

import type {
  CloudAdapter,
  CloudMachine,
  CreateMachineOptions,
  TransportAdapter,
} from "../types";

/**
 * CloudManager communicates with the daemon to manage cloud machine lifecycle.
 * All heavy lifting (provisioning, Docker, Contabo API) happens server-side;
 * this client simply relays commands via JSON-RPC.
 */
export class CloudManager implements CloudAdapter {
  constructor(private transport: TransportAdapter) {}

  async create(opts: CreateMachineOptions): Promise<CloudMachine> {
    return this.transport.call<CloudMachine>("cloud.create", opts);
  }

  async start(machineId: string): Promise<CloudMachine> {
    return this.transport.call<CloudMachine>("cloud.start", { machineId });
  }

  async stop(machineId: string): Promise<CloudMachine> {
    return this.transport.call<CloudMachine>("cloud.stop", { machineId });
  }

  async delete(machineId: string): Promise<void> {
    await this.transport.call("cloud.delete", { machineId });
  }

  async get(machineId: string): Promise<CloudMachine | null> {
    return this.transport.call<CloudMachine | null>("cloud.get", { machineId });
  }

  async list(): Promise<CloudMachine[]> {
    return this.transport.call<CloudMachine[]>("cloud.list", {});
  }

  onStatusChange(
    machineId: string,
    handler: (machine: CloudMachine) => void,
  ): () => void {
    return this.transport.onNotification((method, params) => {
      if (method === "cloud.statusChange") {
        const machine = params as CloudMachine;
        if (machine.id === machineId) handler(machine);
      }
    });
  }
}
