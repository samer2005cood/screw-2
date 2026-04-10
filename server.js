const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// تحديد الفولدر اللي فيه ملفات الـ HTML والـ CSS
app.use(express.static(path.join(__dirname, 'public')));

// تعريف كروت اللعبة بكل خصائصها (الأرقام، النقط، الإيموجي، ونوع الحكم)
const fullDeck = [
    { v: '1', n: 1, e: '🥇' }, { v: '2', n: 2, e: '🥈' }, { v: '3', n: 3, e: '🥉' }, 
    { v: '4', n: 4, e: '🍀' }, { v: '5', n: 5, e: '🌟' }, { v: '6', n: 6, e: '💎' },
    { v: '7', p: 'بص في ورقتك', n: 10, c: '#e8f5e9', e: '👁️', type: 'self' }, 
    { v: '8', p: 'بص في ورقتك', n: 10, c: '#e8f5e9', e: '👁️', type: 'self' },
    { v: '9', p: 'بص عند غيرك', n: 10, c: '#e1f5fe', e: '🕵️', type: 'opp' }, 
    { v: '10', p: 'بص عند غيرك', n: 10, c: '#e1f5fe', e: '🕵️', type: 'opp' },
    { v: 'بصرة', p: 'ارمي كارت من ايدك', n: 10, e: '🗑️', type: 'basra' }, 
    { v: 'خذ وهات', p: 'بدل مع غيرك', n: 10, e: '🤝', type: 'swap' },
    { v: '-1', n: -1, c: '#4caf50', e: '👑' }, 
    { v: '0', p: 'سكرو درايفر', n: 0, c: '#4caf50', e: '🛠️' },
    { v: '25', p: 'سكرو أحمر', n: 25, c: '#f44336', e: '🔥' }, 
    { v: '+20', n: 20, c: '#f44336', e: '💣' }
];

let playerIds = [], currentTurn = 0, playersHands = {}, playersReady = {}, playerNames = {}, mainDeck = [];

// دالة لتجهيز الكروت وخلطها
function initDeck() { 
    mainDeck = [...fullDeck, ...fullDeck, ...fullDeck].sort(() => Math.random() - 0.5); 
}
initDeck();

io.on('connection', (socket) => {
    console.log(`لاعب جديد متصل: ${socket.id}`);

    socket.on('joinGame', (name) => {
        if (!playerIds.includes(socket.id)) playerIds.push(socket.id);
        playerNames[socket.id] = name;
        
        // توزيع 4 كروت لكل لاعب عند الدخول
        playersHands[socket.id] = [mainDeck.pop(), mainDeck.pop(), mainDeck.pop(), mainDeck.pop()];
        
        socket.emit('gameStart', { 
            hand: playersHands[socket.id], 
            isMyTurn: (playerIds[currentTurn] === socket.id) 
        });
    });

    // لما اللاعب يخلص "البصتين" بتوعه في أول الجيم
    socket.on('finishPeek', () => {
        playersReady[socket.id] = true;
        if (playerIds.length >= 2 && playerIds.every(id => playersReady[id])) {
            currentTurn = 0; 
            io.emit('allPlayersReady', playerIds[currentTurn]);
        }
    });

    // سحب كارت من السطح
    socket.on('drawFromDeck', () => {
        if (playerIds[currentTurn] === socket.id) {
            let drawnCard = mainDeck.pop() || fullDeck[Math.floor(Math.random()*fullDeck.length)];
            socket.emit('cardDrawn', drawnCard);
        }
    });

    // تبديل كارت مسحوب بكارت من اليد
    socket.on('swapCard', (data) => {
        if (playerIds[currentTurn] !== socket.id) return;
        playersHands[socket.id][data.index] = data.drawnCard;
        io.emit('updateDiscard', data.oldCard); // الكارت القديم ينزل في الكومة
        socket.emit('handUpdated', playersHands[socket.id]);
        nextTurn();
    });

    // رمي الكارت المسحوب في الكومة (وتفعيل الحكم لو موجود)
    socket.on('discardDrawnCard', (card) => {
        if (playerIds[currentTurn] !== socket.id) return;
        io.emit('updateDiscard', card);
        
        if (card.type) {
            const oppId = playerIds.find(id => id !== socket.id);
            socket.emit('triggerAction', { 
                type: card.type, 
                oppHand: playersHands[oppId] || [], 
                oppName: playerNames[oppId] || "الخصم" 
            });
        }
        nextTurn();
    });

    // تنفيذ "البصرة" (حذف الكارت من اليد)
    socket.on('executeBasra', (idx) => {
        if (playersHands[socket.id] && playersHands[socket.id][idx]) {
            const removed = playersHands[socket.id].splice(idx, 1)[0];
            io.emit('updateDiscard', removed);
            socket.emit('handUpdated', playersHands[socket.id]);
        }
    });

    // لما حد ينادي "سكرو"
    socket.on('callScrew', () => {
        let results = playerIds.map(id => ({ 
            score: playersHands[id].reduce((sum, card) => sum + (card.n || 0), 0), 
            name: playerNames[id] 
        }));
        // الفائز هو صاحب أقل مجموع نقط
        let winner = [...results].sort((a, b) => a.score - b.score)[0];
        io.emit('revealAll', { winner, results });
    });

    // نقل الدور لللاعب التالي
    function nextTurn() { 
        currentTurn = (currentTurn + 1) % playerIds.length; 
        io.emit('turnChanged', playerIds[currentTurn]); 
    }

    socket.on('disconnect', () => { 
        playerIds = playerIds.filter(id => id !== socket.id); 
        console.log(`لاعب خرج: ${socket.id}`);
    });
});

// ضبط البورت بشكل ديناميكي عشان الرفع (Render/Heroku)
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`السكرو شغالة على بورت: ${PORT}`);
});