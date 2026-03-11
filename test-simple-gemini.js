#!/usr/bin/env node

// Using built-in fetch (Node.js 18+)
const BASE_URL = 'http://localhost:18789';
const AUTH_TOKEN = 'beastclaw-local-token';

async function testSimple() {
    console.log('Testing simple Gemini message...');
    
    try {
        // Switch to Gemini
        console.log('1. Switching to Gemini...');
        const switchRes = await fetch(`${BASE_URL}/api/providers/switch`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AUTH_TOKEN}`
            },
            body: JSON.stringify({ provider: 'gemini' })
        });
        const switchData = await switchRes.json();
        console.log('✅ Switch result:', switchData);

        // Test with simple message
        console.log('2. Testing simple message...');
        const res = await fetch(`${BASE_URL}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AUTH_TOKEN}`
            },
            body: JSON.stringify({
                messages: [{ role: 'user', content: 'Hello' }],
                thread_id: 'test-simple'
            })
        });
        
        const data = await res.json();
        console.log('✅ Response received');
        console.log('Content length:', data.choices?.[0]?.message?.content?.length || 0);
        console.log('Content:', JSON.stringify(data.choices?.[0]?.message?.content || ''));
        
    } catch (error) {
        console.error('❌ Test failed:', error.message);
    }
}

testSimple();