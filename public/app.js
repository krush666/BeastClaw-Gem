document.addEventListener('DOMContentLoaded', () => {

    // --- Navigation ---
    const navItems = document.querySelectorAll('.nav-item');
    const panels = document.querySelectorAll('.panel');
    const viewTitle = document.getElementById('current-view-title');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();

            navItems.forEach(n => n.classList.remove('active'));
            panels.forEach(p => p.classList.add('hidden'));

            item.classList.add('active');
            const targetId = item.getAttribute('data-target');
            document.getElementById(targetId).classList.remove('hidden');

            if (targetId === 'config-panel') {
                loadConfig();
            } else if (targetId === 'identity-panel') {
                loadIdentity();
            } else if (targetId === 'overview-panel') {
                loadOverview();
            }
        });
    });

    loadShortcuts();

    async function loadShortcuts() {
        const container = document.getElementById('subagent-shortcuts');
        if (!container) return;

        try {
            const res = await fetch('/provider');
            const data = await res.json();

            // Primary Subagent Button
            const submodel = data.sub_agent_model || 'openai/gpt-oss-120b';
            const rawName = submodel.split('/').pop();
            const friendlyName = rawName.toUpperCase().replace(/-/g, ' ');

            let html = "";

            // Add the specific requested one if it differs
            if (submodel !== 'openai/gpt-oss-120b') {
                html += `
                    <button class="shortcut-btn" data-model="openai/gpt-oss-120b">
                        <span class="icon">🚀</span> 
                        <span>Spawn GPT OSS 120B</span>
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

    let chatMessages = [];
    const authToken = 'beastclaw-local-token';

    async function sendMessage() {
        const text = chatInput.value.trim();
        if (!text) return;

        // Add user msg
        appendMessage('user', text);
        chatInput.value = '';
        chatInput.style.height = '48px';

        chatMessages.push({ role: 'user', content: text });

        appendMessage('assistant', '...', true);

        try {
            const res = await fetch('/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${authToken}`
                },
                body: JSON.stringify({
                    messages: chatMessages,
                    thread_id: 'beast-dashboard'
                })
            });

            const data = await res.json();

            removeTypingIndicator();

            if (data.error) {
                appendMessage('assistant', `⚠️ Error: ${data.error}`);
            } else {
                const aiResp = data.choices[0].message.content;
                chatMessages.push({ role: 'assistant', content: aiResp });
                appendMessage('assistant', aiResp);
            }

        } catch (e) {
            removeTypingIndicator();
            appendMessage('assistant', `⚠️ Connection Error: ${e.message}`);
        }
    }

    function appendMessage(role, text, isTyping = false) {
        const div = document.createElement('div');
        div.className = `chat-message ${role}`;
        if (isTyping) div.id = 'typing-indicator';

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

    // --- Overview Poller ---
    async function loadOverview() {
        if (!document.getElementById('overview-panel').classList.contains('active')) return;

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

    let lastHistoryCount = 0;
    async function refreshChat() {
        if (!document.getElementById('chat-panel').classList.contains('active')) return;
        if (document.getElementById('typing-indicator')) return; // Skip while AI is typing locally

        try {
            const res = await fetch('/agent/runs/beast-dashboard/thread', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            const history = await res.json();

            // If new messages found, redraw chat
            if (history.length > lastHistoryCount) {
                chatHistory.innerHTML = '';
                chatMessages = []; // Sync local history
                history.forEach(msg => {
                    if (msg.role !== 'system') {
                        appendMessage(msg.role, msg.content);
                        chatMessages.push({ role: msg.role, content: msg.content });
                    }
                });
                lastHistoryCount = history.length;

                // Scroll to bottom
                chatHistory.scrollTop = chatHistory.scrollHeight;
            }
        } catch (e) {
            console.warn("Could not poll chat history", e);
        }
    }

    setInterval(checkHealth, 10000);
    setInterval(loadOverview, 3000);
    setInterval(refreshChat, 2000); // Check for sub-agent results every 2 seconds
    checkHealth();
    refreshChat(); // Initial load
});
