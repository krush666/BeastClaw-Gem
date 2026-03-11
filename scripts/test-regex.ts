
function looksLikeFakeToolCall(content: string): boolean {
    const patterns = [
        /\{\s*"tool":\s*"/i,        // Raw JSON { "tool": "
        /Executed Tool:/i,
        /Command: /i,
        /<tool_call>\s*\{/i,       // Incomplete or broken <tool_call>
    ];
    return patterns.some(p => p.test(content));
}

const testCases = [
    { name: "Legit explanation", content: "I will use db.query to find contacts.", expected: false },
    { name: "Legit explanation 2", content: "To check the database, I'll run a shell.exec command.", expected: false },
    { name: "Malformed JSON", content: 'Here is the call: { "tool": "db.query", "args": {} }', expected: true },
    { name: "Broken tag", content: '<tool_call> { "tool": "db.query" }', expected: true },
    { name: "Old pattern 1", content: "Executed Tool: shell.exec", expected: true },
    { name: "Old pattern 2", content: "Command: node script.js", expected: true },
    { name: "Safe mention", content: "I can use browser.search to find info.", expected: false }
];

testCases.forEach(tc => {
    const result = looksLikeFakeToolCall(tc.content);
    console.log(`[${result === tc.expected ? 'PASS' : 'FAIL'}] ${tc.name}: result=${result}, expected=${tc.expected}`);
});
