require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@retconned/kick-js');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

let gameClients = [];
let activeKickClient = null;
let currentChannel = null;
let isConnected = false;
let pendingLogins = new Map();

const recentMessages = new Set();
setInterval(() => recentMessages.clear(), 10000);

app.set('trust proxy', true);
app.use(express.json());
app.use('/assets', express.static(path.join(__dirname, 'assets')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'game.html'));
});

// ==================== OAuth ====================
const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID;
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET;
const REDIRECT_URI = process.env.KICK_REDIRECT_URI || null;

function getRedirectUri(req) {
    if (REDIRECT_URI) return REDIRECT_URI;
    const proto = req.headers['x-forwarded-proto'] || req.protocol;
    return `${proto}://${req.get('host')}/auth/kick/callback`;
}

function generateCodeVerifier() {
    return crypto.randomBytes(32).toString('base64url');
}
function generateCodeChallenge(verifier) {
    return crypto.createHash('sha256').update(verifier).digest('base64url');
}

app.get('/auth/kick', (req, res) => {
    if (!KICK_CLIENT_ID || !KICK_CLIENT_SECRET) {
        console.error('Missing Kick OAuth configuration:', { KICK_CLIENT_ID: !!KICK_CLIENT_ID, KICK_CLIENT_SECRET: !!KICK_CLIENT_SECRET });
        return res.status(500).send('Kick OAuth is not configured. Please set KICK_CLIENT_ID and KICK_CLIENT_SECRET in your environment.');
    }

    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = crypto.randomBytes(16).toString('hex');
    const redirectUri = getRedirectUri(req);
    pendingLogins.set(state, { verifier, redirectUri });
    const prompt = req.query.prompt || 'select_account';

    const params = new URLSearchParams({
        client_id: KICK_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'user:read channel:read events:subscribe',
        state: state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: prompt
    });

    res.redirect(`https://id.kick.com/oauth/authorize?${params.toString()}`);
});

app.get('/auth/kick/callback', async (req, res) => {
    const { code, state } = req.query;
    if (!code || !state) return res.status(400).send('Missing code or state');

    const pending = pendingLogins.get(state);
    if (!pending) return res.status(400).send('Invalid state');
    pendingLogins.delete(state);

    try {
        const tokenParams = new URLSearchParams({
            grant_type: 'authorization_code',
            code: code,
            redirect_uri: pending.redirectUri,
            client_id: KICK_CLIENT_ID,
            client_secret: KICK_CLIENT_SECRET,
            code_verifier: pending.verifier
        });

        const tokenResponse = await fetch('https://id.kick.com/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenParams
        });

        const tokenData = await tokenResponse.json();

        if (!tokenData.access_token) {
            console.error('Token failed:', tokenData);
            return res.status(500).send('Token exchange failed');
        }

        let channelSlug = null;
        try {
            const userRes = await fetch('https://kick.com/api/v2/user', {
                headers: {
                    'Authorization': `Bearer ${tokenData.access_token}`,
                    'User-Agent': 'Mozilla/5.0'
                }
            });
            if (userRes.ok) {
                const userData = await userRes.json();
                channelSlug = userData?.username || userData?.slug || userData?.channel?.slug || userData?.data?.username || userData?.data?.slug || userData?.user?.username || userData?.user?.slug;
                console.log(`✅ Retrieved channel: ${channelSlug}`);
                console.log('User API response shape:', Object.keys(userData));
            } else {
                console.error(`User API failed: ${userRes.status}`);
            }
        } catch (e) {
            console.error('User API error:', e.message);
        }

        if (!channelSlug) {
            try {
                const tokenInfoRes = await fetch('https://id.kick.com/oauth/token/info', {
                    headers: { 'Authorization': `Bearer ${tokenData.access_token}` }
                });
                const tokenInfo = await tokenInfoRes.json();
                channelSlug = tokenInfo?.username || tokenInfo?.sub || tokenInfo?.login || tokenInfo?.preferred_username || tokenInfo?.user?.username || tokenInfo?.user?.slug;
                console.log(`Fallback from token info: ${channelSlug}`);
                console.log('Token info response shape:', Object.keys(tokenInfo));
            } catch (e) {
                console.error('Token info error:', e.message);
            }
        }

        if (!channelSlug) {
            console.warn('Could not detect Kick channel name automatically', { tokenData });
            return res.send(`
                <!DOCTYPE html>
                <html>
                <head>
                    <title>Login Successful</title>
                    <style>
                        body {
                            margin: 0;
                            min-height: 100vh;
                            background: radial-gradient(circle at 20% 30%, #0f172a, #1e1b4b);
                            font-family: 'Segoe UI', system-ui, sans-serif;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            color: #e2e8f0;
                        }
                        .card {
                            background: rgba(15, 23, 42, 0.9);
                            backdrop-filter: blur(12px);
                            border-radius: 32px;
                            padding: 2rem 3rem;
                            text-align: center;
                            border: 1px solid rgba(25, 198, 253, 0.4);
                            box-shadow: 0 8px 24px rgba(0,0,0,0.3);
                        }
                        h1 { color: #19C6FD; margin-bottom: 0.5rem; }
                        input {
                            width: 100%;
                            max-width: 320px;
                            padding: 10px 14px;
                            border-radius: 60px;
                            border: 1px solid rgba(255,255,255,0.15);
                            background: rgba(15, 23, 42, 0.8);
                            color: #e2e8f0;
                            margin: 12px 0;
                            outline: none;
                        }
                        button {
                            margin-top: 1rem;
                            background: linear-gradient(135deg, #19C6FD, #3b82f6);
                            border: none;
                            padding: 10px 24px;
                            border-radius: 60px;
                            font-weight: bold;
                            cursor: pointer;
                            color: #0f172a;
                        }
                        button:hover { transform: scale(1.02); }
                        .hint { color: #94a3b8; margin-top: 16px; font-size: 0.95rem; }
                    </style>
                </head>
                <body>
                    <div class="card">
                        <h1>✅ Login Successful!</h1>
                        <p>We could not detect your Kick channel automatically.</p>
                        <p>Please enter your channel slug below:</p>
                        <input id="channelInput" placeholder="yourchannelname" />
                        <button id="submitBtn">Connect</button>
                        <div class="hint">Your channel slug is the part after kick.com/</div>
                    </div>
                    <script>
                        const token = '${tokenData.access_token}';
                        document.getElementById('submitBtn').addEventListener('click', () => {
                            const channel = document.getElementById('channelInput').value.trim();
                            if (!channel) return;
                            if (window.opener) {
                                window.opener.postMessage({ type: 'KICK_TOKEN', token, channel }, '*');
                            }
                            window.close();
                        });
                        document.getElementById('channelInput').addEventListener('keydown', (event) => {
                            if (event.key === 'Enter') document.getElementById('submitBtn').click();
                        });
                    </script>
                </body>
                </html>
            `);
        }

        console.log(`✅ Login successful → Channel: ${channelSlug}`);

        // Disconnect any existing chat
        if (activeKickClient) {
            try { activeKickClient.disconnect(); } catch(e) {}
            activeKickClient = null;
        }
        isConnected = false;
        currentChannel = null;

        res.send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Login Successful</title>
                <style>
                    body {
                        margin: 0;
                        min-height: 100vh;
                        background: radial-gradient(circle at 20% 30%, #0f172a, #1e1b4b);
                        font-family: 'Segoe UI', system-ui, sans-serif;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        color: #e2e8f0;
                    }
                    .card {
                        background: rgba(15, 23, 42, 0.8);
                        backdrop-filter: blur(12px);
                        border-radius: 32px;
                        padding: 2rem 3rem;
                        text-align: center;
                        border: 1px solid rgba(25, 198, 253, 0.4);
                        box-shadow: 0 8px 24px rgba(0,0,0,0.3);
                    }
                    h1 { color: #19C6FD; margin-bottom: 0.5rem; }
                    button {
                        margin-top: 1.5rem;
                        background: linear-gradient(135deg, #19C6FD, #3b82f6);
                        border: none;
                        padding: 8px 24px;
                        border-radius: 60px;
                        font-weight: bold;
                        cursor: pointer;
                        color: #0f172a;
                    }
                    button:hover { transform: scale(1.02); }
                </style>
            </head>
            <body>
                <div class="card">
                    <h1>✅ Login Successful!</h1>
                    <p>Channel: <strong>${channelSlug}</strong></p>
                    <button onclick="window.close()">Close Window</button>
                </div>
                <script>
                    if (window.opener) {
                        window.opener.postMessage({ 
                            type: 'KICK_TOKEN', 
                            token: '${tokenData.access_token}',
                            channel: '${channelSlug}'
                        }, '*');
                    }
                </script>
            </body>
            </html>
        `);
    } catch (err) {
        console.error('Callback error:', err);
        res.status(500).send('Login failed');
    }
});

// ==================== Chat Reader ====================
function startChatReader(channelName, accessToken) {
    if (activeKickClient) {
        try { activeKickClient.disconnect(); } catch(e) {}
        activeKickClient = null;
    }

    console.log(`🔌 Connecting to channel: ${channelName}`);

    activeKickClient = createClient(channelName, { logger: true, readOnly: true });

    activeKickClient.login({
        type: 'tokens',
        credentials: { bearerToken: accessToken }
    });

    activeKickClient.on('ChatMessage', (message) => {
        const username = message.sender?.username;
        const content = message.content?.trim();
        if (!username || !content) return;

        const msgKey = `${username}:${content}`;
        if (recentMessages.has(msgKey)) {
            console.log(`🔄 Duplicate ignored: ${username}: ${content}`);
            return;
        }
        recentMessages.add(msgKey);

        console.log(`💬 ${username}: ${content}`);

        const payload = JSON.stringify({ type: 'chat', username, content });
        gameClients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) client.send(payload);
        });
    });

    activeKickClient.on('ready', () => {
        console.log(`✅ Successfully connected to ${channelName} chat`);
        isConnected = true;
        currentChannel = channelName;
    });

    activeKickClient.on('error', (err) => console.error('Kick error:', err));
}

app.post('/connect-to-chat', (req, res) => {
    const { channel, token } = req.body;
    if (!channel || !token) {
        return res.status(400).json({ success: false, error: 'Channel and token required' });
    }
    startChatReader(channel, token);
    res.json({ success: true, channel });
});

app.post('/disconnect-chat', (req, res) => {
    if (activeKickClient) {
        try { activeKickClient.disconnect(); } catch(e) {}
        activeKickClient = null;
    }
    isConnected = false;
    currentChannel = null;
    res.json({ success: true });
});

app.get('/chat-status', (req, res) => {
    res.json({ connected: isConnected, channel: currentChannel });
});

wss.on('connection', (ws) => {
    gameClients.push(ws);
    ws.on('close', () => gameClients = gameClients.filter(c => c !== ws));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`✨ Ace Race server running at http://localhost:${PORT}`);
});