/**
 * 🤖 BOT HISPANA PERCUSIÓN - AUTOMATIZADOR DE DMs Y COMENTARIOS
 * ==================================================================
 * VERSIÓN OPTIMIZADA: Incluye Anti-Spam y Timeouts.
 * * Funcionalidad:
 * 1. Escucha eventos de Instagram (Webhook).
 * 2. Detecta palabras clave ("RITMO", "FLAMENCO", "EBOOK").
 * 3. Evita responder múltiples veces al mismo usuario (Cooldown).
 * 4. Envía mensaje de venta personalizado con enlace a Hotmart.
 */

const express = require('express');
const bodyParser = require('body-parser');
const axios = require('axios');

const app = express();
app.use(bodyParser.json());

// --- CONFIGURACIÓN (Rellena esto con tus datos de Meta) ---
const PORT = process.env.PORT || 3000;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || 'TU_TOKEN_DE_ACCESO_AQUI';
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'HISPANA_SECRET_TOKEN'; 
const HOTMART_LINK = 'https://losritmosdelflamenco.kpages.online/jordanmigues'; 

// --- MEMORIA ANTI-SPAM (Cooldown) ---
// Guardamos el ID del usuario y la hora de la última respuesta.
// Evita bucles si el usuario escribe "ritmo" muchas veces seguidas.
const userCooldowns = new Map();
const COOLDOWN_TIME = 120 * 1000; // 2 Minutos en milisegundos

// --- ENDPOINT PARA VERIFICACIÓN (Meta Challenge) ---
app.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('✅ WEBHOOK VERIFICADO CORRECTAMENTE');
            res.status(200).send(challenge);
        } else {
            console.error('❌ Fallo de verificación de token');
            res.sendStatus(403);
        }
    }
});

// --- ENDPOINT PRINCIPAL (Recibir Eventos) ---
app.post('/webhook', (req, res) => {
    const body = req.body;

    if (body.object === 'instagram') {
        // Respondemos a Facebook INMEDIATAMENTE para evitar que reenvíen el evento
        res.status(200).send('EVENTO RECIBIDO');

        body.entry.forEach(async (entry) => {
            // CASO 1: MENSAJE DIRECTO (DM)
            if (entry.messaging) {
                const event = entry.messaging[0];
                if (event.message && event.message.text && !event.message.is_echo) {
                    await handleDM(event.sender.id, event.message.text);
                }
            }

            // CASO 2: COMENTARIO EN PUBLICACIÓN
            if (entry.changes) {
                const change = entry.changes[0];
                if (change.field === 'comments' && change.value.verb === 'add' && change.value.text) {
                    const username = change.value.from ? change.value.from.username : '';
                    await handleComment(change.value.id, change.value.text, username, change.value.from.id);
                }
            }
        });
    } else {
        res.sendStatus(404);
    }
});

// --- LÓGICA: PROCESAR DM ---
async function handleDM(senderId, text) {
    if (!text) return;
    
    // Check de Anti-Spam
    if (isOnCooldown(senderId)) {
        console.log(`⏳ Usuario ${senderId} en cooldown. Ignorando mensaje.`);
        return;
    }

    const mensajeLimpio = text.toLowerCase().trim();
    
    if (mensajeLimpio.includes('ritmo') || mensajeLimpio.includes('ebook') || mensajeLimpio.includes('flamenco')) {
        console.log(`📩 DM detectado de ${senderId}: "${text}"`);
        
        // Activamos cooldown para este usuario
        activateCooldown(senderId);

        // Intentamos obtener el nombre (con timeout de seguridad)
        const nombreUsuario = await getUserName(senderId);
        const mensajeFinal = generarMensajeVenta(nombreUsuario);
        
        await sendInstagramMessage(senderId, mensajeFinal);
    }
}

// --- LÓGICA: PROCESAR COMENTARIO ---
async function handleComment(commentId, text, username, userId) {
    if (!text) return;

    // Check de Anti-Spam (usamos el ID del usuario que comenta si está disponible, o el username)
    const spamKey = userId || username;
    if (isOnCooldown(spamKey)) return;

    const mensajeLimpio = text.toLowerCase().trim();

    if (mensajeLimpio.includes('ritmo') || mensajeLimpio.includes('quiero')) {
        console.log(`💬 Comentario detectado de ${username}: "${text}"`);
        
        activateCooldown(spamKey); // Evitar responder al mismo comentario 2 veces si Facebook duplica evento

        // 1. Like o Respuesta pública (Opcional, ayuda al algoritmo)
        await replyToCommentPublicly(commentId, "¡Te envié la info al privado! 📩🥁");

        // 2. Mensaje Privado
        const mensajeFinal = generarMensajeVenta(username); // En comentarios ya tenemos el username
        await sendPrivateReplyToComment(commentId, mensajeFinal);
    }
}

// --- GENERADOR DE TEXTO ---
function generarMensajeVenta(nombre) {
    // Si tenemos nombre, lo capitalizamos (jordan -> Jordan)
    const nombreCapitalizado = nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : "";
    const saludo = nombreCapitalizado ? `Hola ${nombreCapitalizado}` : "Hola";
    
    return `${saludo}, ¿cómo estás?
Soy Jordan de Hispana Percusión 🥁

Te cuento que el método está en formato eBook y se compone de tres volúmenes. Cada uno está enfocado en un grupo específico de ritmos flamencos para trabajar de forma progresiva.
Incluye ejemplos con partituras y videos donde me podés ver tocando cada patrón y ejercicio, tanto en el cajón como en las palmas.

La propuesta se basa en descomponer el flamenco en 8 ritmos fundamentales. A partir de ahí, vas a poder acompañar cualquier estilo (palo) del flamenco.

El precio del método completo (los tres volúmenes) es de $59.
Si querés ver más detalles, te dejo el enlace a la página:

👉 ${HOTMART_LINK}`;
}

// --- HELPER: OBTENER NOMBRE (Con Timeout) ---
async function getUserName(userId) {
    try {
        // Configuramos un timeout de 3 segundos. Si FB no responde, seguimos sin nombre.
        const response = await axios.get(`https://graph.facebook.com/v18.0/${userId}?fields=name&access_token=${PAGE_ACCESS_TOKEN}`, {
            timeout: 3000 
        });
        const fullName = response.data.name || "";
        return fullName.split(' ')[0]; // Retornamos solo el primer nombre
    } catch (error) {
        console.warn('⚠️ No se pudo obtener nombre (o timeout):', error.message);
        return ""; // Fallback seguro
    }
}

// --- HELPERS: ANTI-SPAM ---
function isOnCooldown(id) {
    if (!userCooldowns.has(id)) return false;
    const lastTime = userCooldowns.get(id);
    if (Date.now() - lastTime < COOLDOWN_TIME) {
        return true;
    }
    userCooldowns.delete(id); // Limpieza si ya pasó el tiempo
    return false;
}

function activateCooldown(id) {
    userCooldowns.set(id, Date.now());
}

// --- FUNCIONES API META ---

async function sendInstagramMessage(recipientId, text) {
    try {
        await axios.post(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
            recipient: { id: recipientId },
            message: { text: text }
        });
        console.log(`✅ Mensaje enviado a ${recipientId}`);
    } catch (error) {
        console.error('❌ Error enviando DM:', error.response ? error.response.data : error.message);
    }
}

async function replyToCommentPublicly(commentId, text) {
    try {
        await axios.post(`https://graph.facebook.com/v18.0/${commentId}/replies?access_token=${PAGE_ACCESS_TOKEN}`, {
            message: text
        });
        console.log(`✅ Respuesta pública enviada al comentario ${commentId}`);
    } catch (error) {
        // A veces falla si el usuario tiene privacidad alta, no es crítico.
        console.warn('⚠️ No se pudo responder públicamente:', error.message);
    }
}

async function sendPrivateReplyToComment(commentId, text) {
    try {
        await axios.post(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
            recipient: { comment_id: commentId },
            message: { text: text }
        });
        console.log(`✅ Private Reply enviado al comentario ${commentId}`);
    } catch (error) {
        console.error('❌ Error enviando Private Reply:', error.response ? error.response.data : error.message);
    }
}

// --- INICIO ---
app.listen(PORT, () => {
    console.log(`🚀 Bot Hispana Percusión ONLINE en puerto ${PORT}`);
});