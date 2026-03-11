
const http = require('http');

const data = JSON.stringify({
    task: "Read workspace/memory.md and tell me what the Current Focus is."
});

const options = {
    hostname: '127.0.0.1',
    port: 18789,
    path: '/agent/spawn',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer beastclaw-local-token',
        'Content-Length': data.length
    }
};

const req = http.request(options, (res) => {
    let body = '';
    res.on('data', chunk => body += chunk);
    res.on('end', () => console.log('Response:', body));
});

req.on('error', (e) => console.error('Error:', e));
req.write(data);
req.end();
