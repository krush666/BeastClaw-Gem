/**
 * BeastClaw — Provider Manager
 * ─────────────────────────────────
 * Manages multiple AI providers (Haimaker, Gemini, etc.) with runtime switching
 */

import { geminiChat, testGeminiConnection, GEMINI_CONFIG } from './gemini';

export type ProviderName = 'gemini';

export interface ProviderInfo {
    name: ProviderName;
    config: any;
    testConnection: () => Promise<{
        ok: boolean;
        model: string;
        message: string;
        latencyMs?: number;
    }>;
    chat: (options: any) => Promise<any>;
    subAgentChat?: (task: string, systemPrompt?: string) => Promise<string>;
}

export interface ProviderStatus {
    name: ProviderName;
    active: boolean;
    healthy: boolean;
    model: string;
    latencyMs?: number;
    lastError?: string;
}

class ProviderManager {
    private providers: Map<ProviderName, ProviderInfo> = new Map();
    private activeProvider: ProviderName = 'gemini';
    private healthStatus: Map<ProviderName, ProviderStatus> = new Map();

    constructor() {
        // Register available providers
        this.registerProvider('gemini', {
            name: 'gemini',
            config: GEMINI_CONFIG,
            testConnection: testGeminiConnection,
            chat: geminiChat,
        });

        // Set initial active provider (always gemini for simplified version)
        this.activeProvider = 'gemini';

        // Initialize health status
        this.providers.forEach((_, name) => {
            this.healthStatus.set(name, {
                name,
                active: name === this.activeProvider,
                healthy: false,
                model: this.providers.get(name)!.config.models.primary,
            });
        });

        // Start health monitoring
        this.startHealthMonitoring();
    }

    private registerProvider(name: ProviderName, provider: ProviderInfo): void {
        this.providers.set(name, provider);
    }


    public getActiveProvider(): ProviderName {
        return this.activeProvider;
    }

    public getActiveProviderInfo(): ProviderInfo | null {
        return this.providers.get(this.activeProvider) || null;
    }

    public getProvider(name: ProviderName): ProviderInfo | null {
        return this.providers.get(name) || null;
    }

    public getAvailableProviders(): ProviderName[] {
        return Array.from(this.providers.keys());
    }

    public async testProvider(name: ProviderName): Promise<ProviderStatus> {
        const provider = this.providers.get(name);
        if (!provider) {
            throw new Error(`Provider ${name} not found`);
        }

        try {
            const result = await provider.testConnection();
            const status: ProviderStatus = {
                name,
                active: name === this.activeProvider,
                healthy: result.ok,
                model: result.model,
                latencyMs: result.latencyMs,
                lastError: result.ok ? undefined : result.message,
            };

            this.healthStatus.set(name, status);
            return status;
        } catch (error) {
            const status: ProviderStatus = {
                name,
                active: name === this.activeProvider,
                healthy: false,
                model: provider.config.models.primary,
                lastError: error instanceof Error ? error.message : String(error),
            };

            this.healthStatus.set(name, status);
            return status;
        }
    }

    public getProviderStatus(name: ProviderName): ProviderStatus | null {
        return this.healthStatus.get(name) || null;
    }

    public getAllProviderStatus(): ProviderStatus[] {
        return Array.from(this.healthStatus.values());
    }

    public async chat(options: any): Promise<any> {
        const provider = this.getActiveProviderInfo();
        if (!provider) {
            throw new Error('No active provider available');
        }

        try {
            const result = await provider.chat(options);
            // Update health status on success
            const status = this.healthStatus.get(this.activeProvider)!;
            status.healthy = true;
            status.lastError = undefined;
            return result;
        } catch (error) {
            // Update health status on failure
            const status = this.healthStatus.get(this.activeProvider)!;
            status.healthy = false;
            status.lastError = error instanceof Error ? error.message : String(error);
            throw error;
        }
    }

    public async subAgentChat(task: string, systemPrompt?: string): Promise<string> {
        const provider = this.getActiveProviderInfo();
        if (!provider) {
            throw new Error('No active provider available');
        }

        if (!provider.subAgentChat) {
            throw new Error(`Sub-agent chat not supported by ${provider.name}`);
        }

        try {
            const result = await provider.subAgentChat(task, systemPrompt);
            // Update health status on success
            const status = this.healthStatus.get(this.activeProvider)!;
            status.healthy = true;
            status.lastError = undefined;
            return result;
        } catch (error) {
            // Update health status on failure
            const status = this.healthStatus.get(this.activeProvider)!;
            status.healthy = false;
            status.lastError = error instanceof Error ? error.message : String(error);
            throw error;
        }
    }

    private async startHealthMonitoring(): Promise<void> {
        // Test all providers initially
        for (const name of this.getAvailableProviders()) {
            await this.testProvider(name);
        }

        // Monitor health every 30 seconds
        setInterval(async () => {
            for (const name of this.getAvailableProviders()) {
                await this.testProvider(name);
            }
        }, 30000);
    }

    public getHealthSummary(): {
        active: ProviderName;
        providers: ProviderStatus[];
        healthyCount: number;
        totalCount: number;
    } {
        const providers = this.getAllProviderStatus();
        const healthyCount = providers.filter(p => p.healthy).length;
        const totalCount = providers.length;

        return {
            active: this.activeProvider,
            providers,
            healthyCount,
            totalCount,
        };
    }
}

// Export singleton instance
export const providerManager = new ProviderManager();

// Export convenience functions
export const getActiveProvider = () => providerManager.getActiveProvider();
export const getAvailableProviders = () => providerManager.getAvailableProviders();
export const testProvider = (name: ProviderName) => providerManager.testProvider(name);
export const getProviderStatus = (name: ProviderName) => providerManager.getProviderStatus(name);
export const getAllProviderStatus = () => providerManager.getAllProviderStatus();
export const getHealthSummary = () => providerManager.getHealthSummary();
export const chat = (options: any) => providerManager.chat(options);
export const subAgentChat = (task: string, systemPrompt?: string) => providerManager.subAgentChat(task, systemPrompt);