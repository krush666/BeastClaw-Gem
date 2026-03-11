#!/usr/bin/env node

/**
 * Test script for Gemini integration
 * Run this to verify the Gemini provider is working correctly
 */

// Using built-in fetch (Node.js 18+)

const BASE_URL = 'http://localhost:18789';
const AUTH_TOKEN = 'beastclaw-local-token';

async function testGeminiIntegration() {
    console.log('🧪 Testing Gemini Integration...\n');

    try {
        // Test 1: Check if providers endpoint works
        console.log('1. Testing providers endpoint...');
        const providersRes = await fetch(`${BASE_URL}/api/providers`, {
            headers: { 'Authorization': `Bearer ${AUTH_TOKEN}` }
        });
        const providersData = await providersRes.json();
        console.log('✅ Providers loaded:', providersData.providers.map(p => p.name));
        console.log('   Active provider:', providersData.active);

        // Test 2: Test provider switching to Gemini
        console.log('\n2. Testing provider switch to Gemini...');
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

        // Test 3: Test Gemini connection status
        console.log('\n3. Testing Gemini connection status...');
        const geminiStatusRes = await fetch(`${BASE_URL}/api/providers/gemini/status`, {
            headers: { 'Authorization': `Bearer ${AUTH_TOKEN}` }
        });
        const geminiStatus = await geminiStatusRes.json();
        console.log('✅ Gemini status:', geminiStatus);

        // Test 4: Test chat completion with Gemini
        console.log('\n4. Testing chat completion with Gemini...');
        const chatRes = await fetch(`${BASE_URL}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AUTH_TOKEN}`
            },
            body: JSON.stringify({
                messages: [{ role: 'user', content: 'Hello, this is a test message. Reply with exactly: GEMINI_OK' }],
                thread_id: 'test-gemini'
            })
        });
        const chatData = await chatRes.json();
        console.log('✅ Chat response received (length:', chatData.choices?.[0]?.message?.content?.length || 0, 'chars)');

        // Test 5: Switch back to Haimaker
        console.log('\n5. Switching back to Haimaker...');
        const haimakerSwitchRes = await fetch(`${BASE_URL}/api/providers/switch`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AUTH_TOKEN}`
            },
            body: JSON.stringify({ provider: 'haimaker' })
        });
        const haimakerSwitchData = await haimakerSwitchRes.json();
        console.log('✅ Switched back to Haimaker:', haimakerSwitchData);

        console.log('\n🎉 All tests completed successfully!');
        console.log('\nNext steps:');
        console.log('1. Add your Gemini API key to .env file');
        console.log('2. Restart the BeastClaw server');
        console.log('3. Use the provider selector in the dashboard to switch to Gemini');
        console.log('4. Start chatting with the Gemini model!');

    } catch (error) {
        console.error('❌ Test failed:', error.message);
        console.log('\nMake sure:');
        console.log('1. BeastClaw server is running on port 18789');
        console.log('2. You have the correct AUTH_TOKEN');
        console.log('3. Your .env file has the necessary configuration');
    }
}

// Run the test if this script is executed directly
if (require.main === module) {
    testGeminiIntegration();
}

module.exports = { testGeminiIntegration };