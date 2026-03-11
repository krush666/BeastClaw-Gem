document.addEventListener('DOMContentLoaded', () => {

    // --- Navigation ---
    const navItems = document.querySelectorAll('.nav-item');
    const panels = document.querySelectorAll('.panel');
    const viewTitle = document.getElementById('current-view-title');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();

            navItems.forEach(n => n.classList.remove('active'));
            panels.forEach(p => {
                p.classList.add('hidden');
                p.classList.remove('active');
            });

            item.classList.add('active');
            const targetId = item.getAttribute('data-target');
            const targetPanel = document.getElementById(targetId);
            targetPanel.classList.remove('hidden');
            targetPanel.classList.add('active');

            if (targetId === 'config-panel') {
                loadConfig();
            } else if (targetId === 'identity-panel') {
                loadIdentity();
            } else if (targetId === 'overview-panel') {
                loadOverview();
            }
        });
    });

    // --- Provider Management ---
    // Gemini-only setup - no provider switching needed
    async function loadProviderStatus() {
        try {
            const res = await fetch('/api/providers', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            const data = await res.json();
            
            // Update provider status indicator
            const providerStatus = document.getElementById('provider-status');
            if (providerStatus) {
                const activeProvider = data.providers.find(p => p.active);
                if (activeProvider && activeProvider.healthy) {
                    providerStatus.style.color = '#00ff41'; // Green for healthy
                    providerStatus.title = `Google Gemini (Healthy)`;
                } else {
                    providerStatus.style.color = '#ff6b00'; // Orange for unhealthy
                    providerStatus.title = `Google Gemini (Unhealthy)`;
                }
            }
        } catch (e) {
            console.warn("Failed to load provider status", e);
        }
    }

    // Load initial provider status
    loadProviderStatus();

    loadShortcuts();

    async function loadShortcuts() {
        const container = document.getElementById('subagent-shortcuts');
        if (!container) return;

        try {
            const res = await fetch('/provider');
            const data = await res.json();

            // Primary Subagent Button - use Gemini models
            const submodel = data.sub_agent_model || 'gemini-3.1-flash-lite-preview';
            const rawName = submodel.split('-').pop();
            const friendlyName = rawName.toUpperCase().replace(/_/g, ' ');

            let html = "";

            // Add the specific requested one if it differs
            if (submodel !== 'gemini-3.1-flash-lite-preview') {
                html += `
                    <button class="shortcut-btn" data-model="gemini-3.1-flash-lite-preview">
                        <span class="icon">🚀</span> 
                        <span>Spawn Gemini Flash Lite</span>
                    </button>
                `;
            }

            html += `
                <button class="shortcut-btn" data-model="${submodel}">
                    <span class="icon">🐾</span> 
                    <span>Spawn ${friendlyName}</span>
                </button>
            `;

            container.innerHTML = html;

            // Attach listeners
            container.querySelectorAll('.shortcut-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const model = btn.getAttribute('data-model');
                    chatInput.value = `/spawn ${model} --task ""`;
                    chatInput.focus();

                    // Move cursor inside the quotes
                    const pos = chatInput.value.length - 1;
                    chatInput.setSelectionRange(pos, pos);

                    // Trigger auto-resize (need to define chatInput before or pass it)
                    chatInput.style.height = '48px';
                    chatInput.style.height = (chatInput.scrollHeight) + 'px';
                });
            });

        } catch (e) {
            console.error("Failed to load subagent shortcuts", e);
        }
    }

    // --- Chat Logic ---
    const chatInput = document.getElementById('chat-input');
    const sendBtn = document.getElementById('send-btn');
    const newChatBtn = document.getElementById('new-chat-btn');
    const ingestBtn = document.getElementById('ingest-btn');
    const chatHistory = document.getElementById('chat-history');

    // Chat auto-resize
    chatInput.addEventListener('input', function () {
        this.style.height = '48px';
        this.style.height = (this.scrollHeight) + 'px';
    });

    chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });

    sendBtn.addEventListener('click', sendMessage);

    // --- Ingest Modal Logic ---
    const ingestModal = document.getElementById('ingest-modal');
    const ingestClose = document.getElementById('ingest-close');
    const ingestSubmit = document.getElementById('ingest-submit');
    const ingestTitle = document.getElementById('ingest-title');
    const ingestTags = document.getElementById('ingest-tags');
    const ingestUrl = document.getElementById('ingest-url');
    const ingestFile = document.getElementById('ingest-file');
    const ingestContent = document.getElementById('ingest-content');
    const ingestToast = document.getElementById('ingest-toast');

    if (ingestBtn) {
        ingestBtn.addEventListener('click', () => {
            ingestModal.classList.remove('hidden');
        });
    }
    if (ingestClose) {
        ingestClose.addEventListener('click', () => {
            ingestModal.classList.add('hidden');
        });
    }

    if (ingestFile) {
        ingestFile.addEventListener('change', async () => {
            const file = ingestFile.files && ingestFile.files[0];
            if (!file) return;
            const text = await file.text();
            ingestContent.value = text;
            if (!ingestTitle.value) ingestTitle.value = file.name;
        });
    }

    if (ingestSubmit) {
        ingestSubmit.addEventListener('click', async () => {
            const payload = {
                title: ingestTitle.value.trim() || undefined,
                tags: ingestTags.value.trim() || undefined,
                source_url: ingestUrl.value.trim() || undefined,
                source: ingestFile && ingestFile.files && ingestFile.files[0] ? 'upload' : 'manual',
                content: ingestContent.value.trim()
            };

            if (!payload.content) {
                showToast('Content is required.', ingestToast);
                return;
            }

            try {
                const res = await fetch('/api/ingest', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${authToken}`
                    },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (data.success) {
                    showToast('Saved to brain!', ingestToast);
                    ingestContent.value = '';
                    ingestTitle.value = '';
                    ingestTags.value = '';
                    ingestUrl.value = '';
                    if (ingestFile) ingestFile.value = '';
                } else {
                    showToast(`Failed: ${data.error || 'Unknown error'}`, ingestToast);
                }
            } catch (e) {
                showToast('Error saving document.', ingestToast);
            }
        });
    }

    let chatMessages = [];
    const authToken = 'beastclaw-local-token';
    // Keep more conversational history client-side; server still performs final clamping.
    const MAX_CONTEXT_MESSAGES = 20;
    let currentThreadId = 'beast-dashboard';

    async function sendMessage() {
        const text = chatInput.value.trim();
        if (!text) return;
        if (text.toLowerCase() === '/newproject') {
            chatInput.value = '';
            chatInput.style.height = '48px';
            await startNewProject();
            return;
        }

        // Add user msg
        appendMessage('user', text);
        chatInput.value = '';
        chatInput.style.height = '48px';

        chatMessages.push({ role: 'user', content: text });
        appendMessage('assistant', '...', true);

        try {
            const outboundMessages = chatMessages.slice(-MAX_CONTEXT_MESSAGES);
            const res = await fetch('/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${authToken}`
                },
                body: JSON.stringify({
                    messages: outboundMessages,
                    thread_id: currentThreadId
                })
            });

            const data = await res.json();
            removeTypingIndicator();

            if (data.error) {
                const errorText = `Error: ${data.error}`;
                const last = chatMessages[chatMessages.length - 1];
                if (!(last && last.role === 'assistant' && last.content === errorText)) {
                    appendMessage('assistant', errorText);
                    chatMessages.push({ role: 'assistant', content: errorText });
                }
            } else {
                const aiResp = data.choices[0].message.content;
                const last = chatMessages[chatMessages.length - 1];
                if (!(last && last.role === 'assistant' && last.content === aiResp)) {
                    chatMessages.push({ role: 'assistant', content: aiResp });
                    appendMessage('assistant', aiResp);
                }
            }

        } catch (e) {
            removeTypingIndicator();
            appendMessage('assistant', `Connection Error: ${e.message}`);
        }
    }

    function resetChatUI() {
        chatMessages = [];
        lastHistoryId = 0;
        removeTypingIndicator();
        chatHistory.innerHTML = `
            <div class="chat-message assistant">
              <div class="avatar">🐾</div>
              <div class="msg-bubble">
                <p>New project session started.</p>
                <p>Thread cache flushed. Ready for fresh directives.</p>
              </div>
            </div>
        `;
    }

    async function startNewProject() {
        try {
            const res = await fetch('/api/newproject', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${authToken}`
                },
                body: JSON.stringify({ thread_id: currentThreadId })
            });
            const data = await res.json();
            if (data?.ok && data?.thread_id) {
                currentThreadId = data.thread_id;
                resetChatUI();
                showToast('New project started. Session reset.');
            } else {
                showToast(`Failed to start new project: ${data?.error || 'Unknown error'}`);
            }
        } catch (e) {
            showToast(`Failed to start new project: ${e.message}`);
        }
    }

    if (newChatBtn) {
        newChatBtn.addEventListener('click', startNewProject);
    }

    function appendMessage(role, text, isTyping = false) {
        const div = document.createElement('div');
        div.className = `chat-message ${role}`;
        if (isTyping) div.id = 'typing-indicator';
        if (role === 'assistant' && typeof text === 'string' && text.startsWith('STATUS |')) {
            div.classList.add('status-update');
        }

        const avatarStr = role === 'user' ? 'U' : '🐾';

        // Securely escape HTML characters to prevent JSON/Code from breaking the DOM
        let escapedText = text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

        // Format code blocks
        let formattedText = escapedText.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');

        // Format inline code
        formattedText = formattedText.replace(/`([^`]+)`/g, '<code>$1</code>');

        // Convert basic newlines to breaks outside of pre tags
        formattedText = formattedText.split(/(<pre><code>[\s\S]*?<\/code><\/pre>)/).map(part => {
            if (part.startsWith('<pre>')) return part;
            return part.replace(/\n/g, '<br>');
        }).join('');

        div.innerHTML = `
            <div class="avatar">${avatarStr}</div>
            <div class="msg-bubble">${formattedText}</div>
        `;

        chatHistory.appendChild(div);
        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

    function removeTypingIndicator() {
        const typing = document.getElementById('typing-indicator');
        if (typing) typing.remove();
    }

    // --- Config Logic ---
    const configEditor = document.getElementById('config-editor');
    const saveConfigBtn = document.getElementById('save-config-btn');
    const configToast = document.getElementById('config-toast');

    async function loadConfig() {
        try {
            const res = await fetch('/api/config');
            const data = await res.json();
            if (data.content) {
                configEditor.value = data.content;
            }
        } catch (e) {
            console.error("Failed to load config.");
        }
    }

    saveConfigBtn.addEventListener('click', async () => {
        try {
            const res = await fetch('/api/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: configEditor.value })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Config saved successfully!');
            } else {
                showToast('Failed to save config.');
            }
        } catch (e) {
            showToast('Error saving config.');
        }
    });

    function showToast(msg, toastEl = configToast) {
        toastEl.textContent = msg;
        toastEl.classList.remove('hidden');
        setTimeout(() => {
            toastEl.classList.add('hidden');
        }, 3000);
    }

    // --- Identity Logic ---
    const identityEditor = document.getElementById('identity-editor');
    const saveIdentityBtn = document.getElementById('save-identity-btn');
    const identityToast = document.getElementById('identity-toast');

    async function loadIdentity() {
        try {
            const res = await fetch('/api/identity');
            const data = await res.json();
            if (data.content !== undefined) {
                identityEditor.value = data.content;
            }
        } catch (e) {
            console.error("Failed to load identity.");
        }
    }

    saveIdentityBtn.addEventListener('click', async () => {
        try {
            const res = await fetch('/api/identity', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: identityEditor.value })
            });
            const data = await res.json();
            if (data.success) {
                showToast('Identity saved successfully!', identityToast);
            } else {
                showToast('Failed to save identity.', identityToast);
            }
        } catch (e) {
            showToast('Error saving identity.', identityToast);
        }
    });

    // --- Health Poller ---
    async function checkHealth() {
        try {
            const res = await fetch('/api/status');
            const data = await res.json();
            const badge = document.getElementById('health-status');
            if (data.status === 'online') {
                badge.innerHTML = '<div class="dot online"></div> Health: OK';
            }
        } catch (e) {
            const badge = document.getElementById('health-status');
            badge.innerHTML = '<div class="dot offline"></div> Offline';
        }
    }

    async function refreshActivity() {
        const badge = document.getElementById('activity-status');
        if (!badge) return;
        try {
            const res = await fetch('/api/activity', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            const data = await res.json();
            if (!data || !data.status || data.status === 'idle') {
                badge.textContent = 'Activity: Idle';
                return;
            }
            if (data.status === 'running_tool' && data.tool) {
                badge.textContent = `Activity: ${data.tool}`;
                return;
            }
            badge.textContent = 'Activity: Thinking';
        } catch {
            badge.textContent = 'Activity: Unknown';
        }
    }

    // --- Overview Poller ---
    async function loadOverview() {
        if (document.getElementById('overview-panel').classList.contains('hidden')) return;

        try {
            const res = await fetch('/api/overview', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            const data = await res.json();

            // Vitals
            if (data.vitals) {
                document.getElementById('vital-uptime').textContent = formatUptime(data.vitals.uptime);
                document.getElementById('vital-rss').textContent = data.vitals.memory.rss;
                document.getElementById('vital-heap').textContent = data.vitals.memory.heapUsed;
            }

            // Skills
            if (data.skills) {
                document.getElementById('skills-count').textContent = data.skillsCount;
                const skillsUl = document.getElementById('skills-ul');
                skillsUl.innerHTML = data.skills.map(skill =>
                    `<li><span>${skill}</span> <span class="badge">Active</span></li>`
                ).join('');
            }

            // Active Runs
            if (data.activeRuns) {
                document.getElementById('active-agents-count').textContent = data.activeCount;
                const tbody = document.getElementById('active-agents-tbody');

                if (data.activeRuns.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:#666">No active background tasks.</td></tr>`;
                } else {
                    tbody.innerHTML = data.activeRuns.map(run => `
                        <tr class="run-row ${selectedRunId === run.id ? 'selected' : ''}" data-id="${run.id}">
                            <td style="font-family:monospace;color:#aaa">${run.id.slice(0, 8)}</td>
                            <td class="task-cell" title="${run.task}">${run.task}</td>
                            <td><span class="status-tag ${run.status}">${run.status}</span></td>
                            <td><button class="btn-kill" data-id="${run.id}">Kill</button></td>
                        </tr>
                    `).join('');
                }
            }

            // Recent Runs
            if (data.recentRuns) {
                const historyUl = document.getElementById('history-ul');
                if (data.recentRuns.length === 0) {
                    historyUl.innerHTML = `<li style="justify-content:center;color:#666">No history available.</li>`;
                } else {
                    historyUl.innerHTML = data.recentRuns.map(run => `
                        <li class="run-row ${selectedRunId === run.id ? 'selected' : ''}" data-id="${run.id}">
                            <span class="task-cell" style="max-width:300px" title="${run.task}">${run.task.substring(0, 30)}...</span>
                            <span class="status-tag ${run.status}">${run.status}</span>
                        </li>
                    `).join('');
                }
            }

            // Add Click Handlers for logs
            document.querySelectorAll('.run-row').forEach(row => {
                row.addEventListener('click', () => {
                    const id = row.getAttribute('data-id');
                    selectedRunId = id;
                    // Find it in the data we just got
                    const allRuns = [...(data.activeRuns || []), ...(data.recentRuns || [])];
                    const selectedRun = allRuns.find(r => r.id === selectedRunId);
                    if (selectedRun) {
                        updateLogDisplay(selectedRun);
                    }
                });
            });

            // Re-attach kill handlers
            document.querySelectorAll('.btn-kill').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const id = btn.getAttribute('data-id');
                    killRun(id);
                };
            });

            // If we have a selected run, update the logs automatically on poll
            if (selectedRunId) {
                const allRuns = [...(data.activeRuns || []), ...(data.recentRuns || [])];
                const selectedRun = allRuns.find(r => r.id === selectedRunId);
                if (selectedRun) updateLogDisplay(selectedRun);
            }

        } catch (e) {
            console.error("Failed to load overview data", e);
        }
    }

    let selectedRunId = null;
    function updateLogDisplay(run) {
        const logIdEl = document.getElementById('active-log-id');
        const logBox = document.getElementById('live-logs-container');
        if (!logIdEl || !logBox) return;

        logIdEl.textContent = `Run ID: ${run.id}`;
        logBox.textContent = run.result || (run.status === 'running' ? 'Running...' : 'No logs available yet.');
        logBox.scrollTop = logBox.scrollHeight;
    }

    async function killRun(id) {
        if (!confirm(`Are you sure you want to terminate run ${id}?`)) return;
        try {
            await fetch(`/agent/runs/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            loadOverview(); // Refresh immediately
        } catch (e) {
            alert('Failed to kill run.');
        }
    }

    function formatUptime(seconds) {
        const d = Math.floor(seconds / (3600 * 24));
        const h = Math.floor(seconds % (3600 * 24) / 3600);
        const m = Math.floor(seconds % 3600 / 60);
        const s = Math.floor(seconds % 60);
        if (d > 0) return `${d}d ${h}h`;
        if (h > 0) return `${h}h ${m}m`;
        if (m > 0) return `${m}m ${s}s`;
        return `${s}s`;
    }

    function isRenderableMessage(msg) {
        if (!msg || msg.role === 'system') return false;
        if (msg.role === 'assistant' && typeof msg.content === 'string') {
            if (msg.content.includes('<tool_call>')) return false;
            if (msg.content.startsWith('[TOOL RESULT]')) return false;
            if (msg.content.includes('**Progress:**')) return false;
        }
        return true;
    }

    function isStatusMessage(msg) {
        return msg && msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('STATUS |');
    }

    function isDuplicateRenderable(msg) {
        if (!msg || isStatusMessage(msg)) return false;
        
        // Check if this exact message already exists in our chatMessages array
        // We need to check all messages, not just the last one, because messages
        // can be added from different sources (user input vs server sync)
        return chatMessages.some(existingMsg => 
            existingMsg.role === msg.role && 
            existingMsg.content === msg.content
        );
    }

    let lastHistoryId = 0;
    let isInitialLoad = true;
    
    async function refreshChat() {
        if (document.getElementById('chat-panel').classList.contains('hidden')) return;

        try {
            const query = lastHistoryId > 0 ? `?since_id=${lastHistoryId}` : '';
            const res = await fetch(`/agent/runs/${currentThreadId}/thread${query}`, {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            const history = await res.json();
            if (!Array.isArray(history) || history.length === 0) return;

            // First sync: rebuild from full thread payload (only on initial load)
            if (lastHistoryId === 0 && isInitialLoad) {
                isInitialLoad = false;
                chatHistory.innerHTML = '';
                chatMessages = [];
                
                // Batch DOM operations for better performance
                const fragment = document.createDocumentFragment();
                history.forEach(msg => {
                    if (isRenderableMessage(msg)) {
                        const messageElement = createMessageElement(msg.role, msg.content);
                        fragment.appendChild(messageElement);
                        if (!isStatusMessage(msg)) {
                            chatMessages.push({ role: msg.role, content: msg.content });
                        }
                    }
                    if (typeof msg.id === 'number' && msg.id > lastHistoryId) {
                        lastHistoryId = msg.id;
                    }
                });
                
                chatHistory.appendChild(fragment);
                chatHistory.scrollTop = chatHistory.scrollHeight;
            } else {
                // Incremental sync: append only new messages.
                history.forEach(msg => {
                    if (isRenderableMessage(msg)) {
                        if (isDuplicateRenderable(msg)) {
                            if (typeof msg.id === 'number' && msg.id > lastHistoryId) {
                                lastHistoryId = msg.id;
                            }
                            return;
                        }
                        if (msg.role === 'assistant') {
                            removeTypingIndicator();
                        }
                        appendMessage(msg.role, msg.content);
                        if (!isStatusMessage(msg)) {
                            chatMessages.push({ role: msg.role, content: msg.content });
                        }
                    }
                    if (typeof msg.id === 'number' && msg.id > lastHistoryId) {
                        lastHistoryId = msg.id;
                    }
                });
            }
        } catch (e) {
            console.warn("Could not poll chat history", e);
        }
    }

    function createMessageElement(role, text) {
        const div = document.createElement('div');
        div.className = `chat-message ${role}`;
        if (role === 'assistant' && typeof text === 'string' && text.startsWith('STATUS |')) {
            div.classList.add('status-update');
        }

        const avatarStr = role === 'user' ? 'U' : '🐾';

        // Securely escape HTML characters to prevent JSON/Code from breaking the DOM
        let escapedText = text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

        // Format code blocks
        let formattedText = escapedText.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');

        // Format inline code
        formattedText = formattedText.replace(/`([^`]+)`/g, '<code>$1</code>');

        // Convert basic newlines to breaks outside of pre tags
        formattedText = formattedText.split(/(<pre><code>[\s\S]*?<\/code><\/pre>)/).map(part => {
            if (part.startsWith('<pre>')) return part;
            return part.replace(/\n/g, '<br>');
        }).join('');

        div.innerHTML = `
            <div class="avatar">${avatarStr}</div>
            <div class="msg-bubble">${formattedText}</div>
        `;

        return div;
    }

    setInterval(checkHealth, 10000);
    setInterval(refreshActivity, 2000);
    setInterval(loadOverview, 3000);
    setInterval(refreshChat, 2000); // Check for sub-agent results every 2 seconds
    checkHealth();
    refreshActivity();
    refreshChat(); // Initial load
});
