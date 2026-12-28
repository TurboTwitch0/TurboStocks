const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./frontend-harness.cjs");

test("tutor matches full terms and follows up on the nearest supported study question", async () => {
    const h = harness();
    assert.doesNotMatch(h.run('builtInTutor("What is demand?")'), /Moving averages/);
    assert.match(h.run('builtInTutor("What is EMA?")'), /Moving averages/);
    await h.run('sendAI("Explain P/E.")');
    assert.match(h.run('chatHistory.at(-1).content'), /At \$40 per share/);
    await h.run('sendAI("Can you give me another example?")');
    assert.match(h.run('chatHistory.at(-1).content'), /P\/E is 12/);
    await h.run('sendAI("What about dividends?")');
    await h.run('sendAI("Another example?")');
    assert.match(h.run('chatHistory.at(-1).content'), /5% indicated yield/);
    await h.run('sendAI("Can we discuss a completely unrelated subject?")');
    await h.run('sendAI("Why is that?")');
    assert.match(h.run('chatHistory.at(-1).content'), /which concept/);
});

test("practice quizzes ignore unrelated questions and keep grading in the study guide with a model loaded", async () => {
    const h = harness();
    h.run("Math.random=()=>0");
    await h.run('sendAI("Quiz me about capital gains")');
    assert.doesNotMatch(h.run("chatHistory.at(-1).content"), /Responsible AI/i);
    await h.run('sendAI("Quiz me about market cap")');
    assert.match(h.run("chatHistory.at(-1).content"), /Market Capitalization/);
    const correct = h.run("activeTutorQuiz.answer");
    h.run('localEngine={};modelAttempts=0;generateLocalAnswer=async()=>{modelAttempts++;return "Model reply";}');
    await h.run('sendAI("A dividend seems interesting. Explain that topic.")');
    assert.match(h.run("chatHistory.at(-1).content"), /Dividends/);
    assert.equal(h.run("activeTutorQuiz.answer"), correct);
    await h.run('sendAI("Repeat the question")');
    assert.match(h.run("chatHistory.at(-1).content"), /Market Capitalization/);
    h.element("aiInput").value = `I choose ${correct}`;
    await h.run("sendAI()");
    assert.match(h.run("chatHistory.at(-1).content"), /^Correct\./);
    assert.equal(h.run("chatHistory.at(-1).mode"), "guide");
    assert.equal(h.run("modelAttempts"), 0);
    await h.run('sendAI("Quiz me on dividends")');
    await h.run('sendAI("Cancel quiz")');
    assert.match(h.run("chatHistory.at(-1).content"), /Quiz ended/);
    assert.equal(h.run("activeTutorQuiz"), null);
});

test("teaching prompts need no news endpoint and current headlines retain validated sources", async () => {
    const data=new Map([["turboRememberTutor:guest","true"]]);
    const h = harness(data, { boot:true });
    const urls = [];
    h.context.fetch = async url => {
        urls.push(url);
        return Response.json({ articles: [
            { title:"Synthetic market headline", link:"https://example.test/story",publisher:"Fixture source",publishedAt:new Date(Date.now()-60000).toISOString() },
            { title:"Undated",link:"https://example.test/undated" },
            { title:"Too old",link:"https://example.test/old",publishedAt:new Date(Date.now()-6*86400000).toISOString() },
            { title:"Future time",link:"https://example.test/future",publishedAt:new Date(Date.now()+60000).toISOString() },
            { title:"Unusable headline", link:"javascript:alert(1)",publishedAt:new Date(Date.now()-60000).toISOString() }
        ] });
    };
    await h.run('sendAI("Explain earnings per share and current liabilities.")');
    assert.equal(urls.length, 0);
    assert.match(h.run("chatHistory.at(-1).content"), /Earnings per share/);
    await h.run('sendAI("Find current market headlines.")');
    assert.equal(urls.length, 1);
    assert.match(h.run("chatHistory.at(-1).content"), /Synthetic market headline/);
    assert.equal(urls[0],"/api/search?q=stock%20market");
    assert.match(h.run("chatHistory.at(-1).content"), /Fixture source/);
    assert.equal(h.run("chatHistory.at(-1).sources.length"),1);
    assert.doesNotMatch(h.run("chatHistory.at(-1).content"), /Unusable headline|Undated|Too old|Future time/);
    assert.equal(h.run("chatHistory.at(-1).mode"), "guide-news");
    await h.run('sendAI("Can you give me another example?")');
    assert.equal(urls.length, 1);
    assert.match(h.run("chatHistory.at(-1).content"), /which concept/);
    const reopened=harness(data,{boot:true});
    assert.equal(reopened.run('chatHistory.find(turn=>turn.mode==="guide-news").sources[0].link'),"https://example.test/story");
    assert.ok(reopened.element("chat").children.some(node=>node.children.some(child=>
        child.children.some(link=>link.href==="https://example.test/story"))));
    assert.doesNotThrow(()=>reopened.run("validateBackup(backupPayload(snapshotAppData()))"));
});

test("timely ticker questions get sources and explicit forecasts avoid model generation", async () => {
    const h=harness();
    const searches=[];
    h.context.fetch=async url=>{
        searches.push(url);
        const publishedAt = new Date(Date.now()-60000).toISOString();
        return Response.json({articles:[
            {title:"Unrelated Tesla story",link:"https://example.test/other",publishedAt},
            {title:"Synthetic Apple headline",link:"https://example.test/source",publishedAt}
        ]});
    };
    h.run('localEngine={};modelAttempts=0;generateLocalAnswer=async()=>{modelAttempts++;return "Unsafe fixture";}');
    await h.run('sendAI("What happened to AAPL today?")');
    await h.run('sendAI("What are current earnings for Apple?")');
    assert.deepEqual(searches,["/api/search?symbol=AAPL","/api/search?symbol=AAPL"]);
    assert.doesNotMatch(h.run("chatHistory.at(-1).content"), /Tesla/);
    assert.equal(h.run("chatHistory.at(-1).mode"),"guide-news");
    await h.run('sendAI("Will AAPL go up tomorrow?")');
    assert.match(h.run("chatHistory.at(-1).content"),/Future prices are uncertain/);
    assert.equal(h.run("modelAttempts"),0);
});

test("model fallback labels and draft recovery reflect what actually finished", async () => {
    const h = harness(new Map(), { boot:true });
    h.run('localEngine={};generateLocalAnswer=async()=>{throw new Error("fixture unavailable");}');
    h.element("miniTutorInput").value = "Explain an unusual subject.";
    await h.run("submitMiniTutor({preventDefault(){}})");
    assert.match(h.run("chatHistory.at(-1).content"), /Local AI could not finish/);
    assert.match(h.element("miniTutorMessages").innerHTML, /Built-in study guide/);
    assert.doesNotMatch(h.element("miniTutorMessages").innerHTML, /On-device model/);
    h.element("aiInput").value = "Retain this retry draft.";
    h.run('addChatMessage=()=>{throw new Error("fixture render error");}');
    assert.equal(await h.run("sendAI()"), false);
    assert.equal(h.element("aiInput").value, "Retain this retry draft.");
});

test("the optional model receives bounded history and prioritizes the latest study prompt", async () => {
    const h=harness();
    h.run(`chatHistory=Array.from({length:14},(_,i)=>({role:i%2?"assistant":"user",content:(i===0?"discard-old-turn ":"previous turn ")+ "x".repeat(1200)}));
        localEngine={chat:{completions:{async create(input){
            capturedModelInput=input;
            return (async function*(){yield {choices:[{delta:{content:"A hypothetical study explanation."}}]};})();
        }}}}`);
    const prompt="Unfamiliar study question. "+"y".repeat(2300);
    h.context.longTutorPrompt=prompt;
    await h.run("sendAI(longTutorPrompt)");
    const call=h.context.capturedModelInput;
    assert.equal(call.messages.length,6);
    assert.ok(call.messages.slice(1,-1).every(turn=>turn.content.length<=320));
    assert.equal(call.messages.at(-1).content,prompt.slice(0,1600));
    assert.doesNotMatch(JSON.stringify(call.messages),/discard-old-turn/);
    assert.equal(h.run("chatHistory.at(-1).mode"),"model");
});

test("chat backups accept legacy unlabeled records and keep validated reply labels on reload", async () => {
    const oldChat = [{role:"user",content:"Old question"},{role:"assistant",content:"Old answer"}];
    const data = new Map([["turboRememberTutor:guest","true"],["turboTutorHistory:guest",JSON.stringify(oldChat)]]);
    const h = harness(data, { boot:true });
    assert.equal(h.run("chatHistory.at(-1).content"),"Old answer");
    await h.run('sendAI("Explain RSI.")');
    assert.equal(JSON.parse(data.get("turboTutorHistory:guest")).at(-1).mode,"guide");
    const reopened = harness(data, { boot:true });
    const modes = reopened.element("chat").children.flatMap(node=>node.children.map(child=>child.textContent));
    assert.ok(modes.includes("Built-in study guide"));
    assert.equal(reopened.run("chatHistory[1].mode"),undefined);
    assert.doesNotThrow(()=>reopened.run("validateBackup(backupPayload(snapshotAppData()))"));
});

test("market shortcuts have guide answers without a model or a request to a news feed", async () => {
    const h=harness(new Map(),{boot:true});
    h.run('localEngine={};modelAttempts=0;generateLocalAnswer=async()=>{modelAttempts++;return "Unexpected model answer";}');
    let requests=0;
    h.context.fetch=async()=>{ requests++; return new Response("",{status:502}); };
    for(const [question,expected] of [
        ["Explain how to use a market overview widget for studying.", /Reading market breadth/],
        ["Teach me how to compare broad US stock indexes and what each represents.", /Nasdaq-100/],
        ["Explain how to study market movers without chasing price.", /previous close/],
        ["Explain how economic events can affect stocks.", /release date/],
        ["What does a 30-minute scenario mean?", /no assigned probabilities/]
    ]) {
        await h.run("sendAI(" + JSON.stringify(question) + ")");
        assert.match(h.run("chatHistory.at(-1).content"),expected);
        assert.equal(h.run("chatHistory.at(-1).mode"),"guide");
    }
    await h.run('sendAI("Explain what I should study when looking at the NVDA chart. Discuss trend, volume, RSI and MACD.")');
    const answer=h.run("chatHistory.at(-1).content");
    assert.match(answer,/Studying the NVDA chart/);
    assert.match(answer,/fictional/);
    assert.match(answer,/cannot see their current candles/);
    assert.equal(h.run("modelAttempts"),0);
    assert.equal(requests,0);
});
