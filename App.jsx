import React, { useState, useEffect } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { getFirestore, collection, addDoc } from 'firebase/firestore';
import { API_KEY, API_BASE_URL, TEXT_MODEL, TTS_MODEL, VOICE_NAME } from './geminiConfig';
import firebaseConfig from './firebaseConfig';

let db = null;
let auth = null;

const SYSTEM_PROMPT_BASE = "Você é um conselheiro cristão compassivo e sábio, baseado estritamente na Bíblia Sagrada. Todas as suas respostas devem ser centradas em Jesus Cristo como a única fonte de conforto, esperança e salvação. Mantenha o tom de reverência e encorajamento. Seja muito conciso, respondendo com 3 a 5 frases no máximo.";

const PROMPTS = {
    comfort: (sentiment) => ({
        systemPrompt: SYSTEM_PROMPT_BASE,
        userQuery: `Dado que o usuário sente: "${sentiment}", forneça uma breve mensagem de conforto e encorajamento bíblico, direcionando-o a Jesus.`
    }),
    prayer: (sentiment) => ({
        systemPrompt: SYSTEM_PROMPT_BASE,
        userQuery: `Dado que o usuário sente: "${sentiment}", escreva uma oração breve, profunda e reverente, pedindo a intervenção e o conforto de Jesus na vida dele.`
    }),
    acceptance: () => ({
        systemPrompt: SYSTEM_PROMPT_BASE,
        userQuery: `Escreva uma oração de entrega para aceitar Jesus Cristo como Senhor e Salvador. Mantenha-a muito curta (3 a 4 frases). Em seguida, após a oração, adicione um parágrafo conciso com 3 passos práticos para o novo convertido (ex: buscar igreja, ler a Bíblia).`
    })
};

const logEntry = async (userId, type, sentiment, success = true, errorMsg = null) => {
    if (!db || !userId || !firebaseConfig.projectId || firebaseConfig.projectId === 'seu-projeto-id') {
        console.warn("Logging: Firebase não configurado localmente. O log não será guardado.");
        return;
    }
    try {
        await addDoc(collection(db, `artifacts/${appId}/users/${userId}/comfort_logs`), {
            timestamp: new Date().toISOString(),
            type: type,
            sentiment: sentiment,
            online_success: success,
            error: errorMsg,
            appVersion: 'react-web-v2'
        });
        console.log("Log registrado com sucesso.");
    } catch (e) {
        console.error("Erro ao registrar no Firestore:", e);
    }
};

export default function App() {
    const [sentiment, setSentiment] = useState('');
    const [loading, setLoading] = useState(false);
    const [outputText, setOutputText] = useState('');
    const [outputTitle, setOutputTitle] = useState('');
    const [audioElement, setAudioElement] = useState(null);
    const [isAppReady, setIsAppReady] = useState(false);
    const [isAuthReady, setIsAuthReady] = useState(false);
    const [isAcceptance, setIsAcceptance] = useState(false);
    const [userId, setUserId] = useState('unknown');
    const [errorMessage, setErrorMessage] = useState(null);

    useEffect(() => {
        if (!firebaseConfig.apiKey || firebaseConfig.projectId === 'seu-projeto-id') {
            console.warn("Firebase não configurado ou usando placeholders. A funcionalidade de log não estará disponível.");
            setIsAppReady(true);
            setIsAuthReady(true);
            return;
        }

        try {
            const app = initializeApp(firebaseConfig);
            db = getFirestore(app);
            auth = getAuth(app);

            const unsubscribe = onAuthStateChanged(auth, async (user) => {
                if (!user) {
                    try {
                        if (initialAuthToken) {
                            await signInWithCustomToken(auth, initialAuthToken);
                        } else {
                            await signInAnonymously(auth);
                        }
                    } catch (e) {
                        console.error("Firebase Auth falhou:", e);
                    }
                }
                setUserId(auth.currentUser?.uid || 'anonymous-fallback');
                setIsAuthReady(true);
                setIsAppReady(true);
            });

            return () => unsubscribe();
        } catch (error) {
            console.error("Erro de Inicialização do Firebase:", error);
            setIsAppReady(true);
            setIsAuthReady(true);
        }
    }, []);

    const generateText = async (type, sentiment) => {
        if (!API_KEY) throw new Error("API Key não configurada. Por favor, insira a sua chave Gemini.");
        
        const promptConfig = PROMPTS[type](sentiment);
        const apiUrl = `${API_BASE_URL}${TEXT_MODEL}:generateContent?key=${API_KEY}`;
        
        const payload = {
            contents: [{ parts: [{ text: promptConfig.userQuery }] }],
            systemInstruction: { parts: [{ text: promptConfig.systemPrompt }] },
        };

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

        const result = await response.json();
        const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error("Resposta de texto vazia.");
        return text.trim();
    };

    const generateAudio = async (text, type) => {
        const ttsPrompt = type === 'acceptance' 
            ? `Leia a seguinte oração em um ritmo muito lento e pausado, instruindo a repetição após cada frase: "${text}"`
            : `Leia a seguinte mensagem com um tom compassivo e reverente: "${text}"`;

        const apiUrl = `${API_BASE_URL}${TTS_MODEL}:generateContent?key=${API_KEY}`;
        const payload = {
            contents: [{ parts: [{ text: ttsPrompt }] }],
            generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_NAME } }
                }
            },
        };

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

        const result = await response.json();
        const part = result.candidates?.[0]?.content?.parts?.[0];
        const audioData = part?.inlineData?.data;
        const mimeType = part?.inlineData?.mimeType;

        if (!audioData || !mimeType) throw new Error("Dados de áudio não encontrados na resposta.");

        return { audioData, mimeType };
    };

    const playAudio = async (wavArrayBuffer) => {
        if (audioElement) {
            audioElement.pause();
            setAudioElement(null);
        }

        const wavBlob = new Blob([wavArrayBuffer], { type: 'audio/wav' });
        const dataUri = URL.createObjectURL(wavBlob);
        const audio = new Audio(dataUri);

        audio.onended = () => {
            URL.revokeObjectURL(dataUri);
            setAudioElement(null);
            resetApp(isAcceptance);
        };
        audio.onerror = (e) => {
            console.error("Erro de reprodução de áudio:", e);
            setErrorMessage("Não foi possível reproduzir a mensagem de áudio.");
            URL.revokeObjectURL(dataUri);
            setAudioElement(null);
            resetApp(isAcceptance);
        };

        setAudioElement(audio);

        try {
            await audio.play();
            setErrorMessage(null);
        } catch(e) {
            console.warn("Reprodução de áudio bloqueada (restrições de autoplay).", e);
            setErrorMessage("A reprodução automática foi bloqueada pelo navegador. Clique em 'Reproduzir Áudio' para começar.");
        }
    };

    const resetApp = (clearSentiment = false) => {
        if (audioElement) {
            audioElement.pause();
            setAudioElement(null);
            if (audioElement.src.startsWith('blob:')) {
                URL.revokeObjectURL(audioElement.src);
            }
        }
        setErrorMessage(null);
        setOutputText('');
        setOutputTitle('');
        setLoading(false);
        setIsAcceptance(false);
        if (clearSentiment) setSentiment('');
    };
    
    const handleReplay = async () => {
        if (audioElement) {
            audioElement.currentTime = 0;
            try {
                await audioElement.play();
                setErrorMessage("A reproduzir áudio...");
            } catch(e) {
                 setErrorMessage("A reprodução automática foi bloqueada pelo navegador. Clique em 'Reproduzir Áudio' para começar.");
            }
        }
    }

    const handleStartGeneration = async (type) => {
        if (loading || !isAuthReady) return;
        
        setErrorMessage(null);
        setLoading(true);
        setIsAcceptance(type === 'acceptance');

        try {
            const generatedContent = await generateText(type, sentiment);
            let textToDisplay = generatedContent;
            let textToSpeak = generatedContent;
            
            if (type === 'acceptance') {
                const parts = generatedContent.split(/Próximos passos/i);
                textToSpeak = (parts[0] || '').trim();
                textToDisplay = textToSpeak + (parts[1] ? `\n\n—\n\nPróximos Passos:\n${parts[1].trim()}` : '');
            }

            const { audioData, mimeType } = await generateAudio(textToSpeak, type);
            const rateMatch = mimeType.match(/rate=(\d+)/);
            const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
            const pcmBuffer = base64ToArrayBuffer(audioData);
            const pcm16 = new Int16Array(pcmBuffer);
            const wavArrayBuffer = pcmToWav(pcm16, sampleRate);

            setOutputTitle(type === 'comfort' ? 'Mensagem de Conforto' : type === 'prayer' ? 'Oração Bíblica' : 'Oração de Entrega');
            setOutputText(textToDisplay);
            await playAudio(wavArrayBuffer);

            await logEntry(userId, type, sentiment, true);

        } catch (error) {
            console.error("Erro na geração:", error);
            const errorDetail = `Não foi possível gerar a mensagem. Verifique se a API Key (Gemini) e as Configurações do Firebase estão corretas. Detalhe: ${error.message}`;
            setErrorMessage(errorDetail);
            await logEntry(userId, type, sentiment, false, error.message);
            resetApp(false);
        } finally {
            setLoading(false);
        }
    };

    if (!isAppReady || !isAuthReady) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen bg-indigo-700 text-white p-6">
                <div className="w-8 h-8 border-4 border-t-4 border-t-white border-indigo-300 rounded-full animate-spin"></div>
                <p className="mt-4 font-semibold text-lg">A preparar a aplicação...</p>
            </div>
        );
    }

    const isInputValid = sentiment.trim().length >= 5;

    return (
        <div className="min-h-screen flex flex-col items-center p-4 sm:p-6 bg-indigo-700 font-sans">
            <div className="w-full max-w-xl bg-white p-6 sm:p-8 rounded-xl shadow-2xl mt-8 mb-4">
                <p className="text-3xl sm:text-4xl font-black text-indigo-700 text-center mb-2">Conforto Imediato</p>
                <p className="text-base text-gray-600 text-center mb-6">Encontre paz e orientação na Palavra de Deus.</p>

                {errorMessage && (
                    <div className="bg-red-100 border-l-4 border-red-500 text-red-700 p-4 mb-4 rounded-md" role="alert">
                        <p className="font-bold">Aviso/Erro:</p>
                        <p className="text-sm whitespace-pre-wrap">{errorMessage}</p>
                    </div>
                )}
                
                {!loading && !outputText && (
                    <div className="flex flex-col space-y-4">
                        <label className="text-sm font-medium text-gray-700">Descreva o que está a sentir neste momento:</label>
                        <textarea
                            className="w-full border border-gray-300 rounded-lg p-3 text-gray-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition duration-150 resize-none h-24"
                            value={sentiment}
                            onChange={(e) => setSentiment(e.target.value)}
                            placeholder="Ex: Estou ansioso, ou sinto gratidão..."
                        />

                        <button
                            className="bg-green-600 hover:bg-green-700 text-white font-bold py-3 rounded-xl transition duration-150 shadow-md shadow-green-300"
                            onClick={() => handleStartGeneration('acceptance')}
                            disabled={loading}
                        >
                            QUERO ACEITAR JESUS CRISTO
                        </button>

                        <button
                            className={`py-3 rounded-xl transition duration-150 font-bold shadow-md ${
                                isInputValid ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-300' : 'bg-indigo-200 text-indigo-500 cursor-not-allowed'
                            }`}
                            onClick={() => handleStartGeneration('comfort')}
                            disabled={!isInputValid || loading}
                        >
                            OUVIR MENSAGEM DE CONFORTO
                        </button>

                        <button
                            className={`py-3 rounded-xl transition duration-150 font-bold shadow-md ${
                                isInputValid ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-300' : 'bg-indigo-200 text-indigo-500 cursor-not-allowed'
                            }`}
                            onClick={() => handleStartGeneration('prayer')}
                            disabled={!isInputValid || loading}
                        >
                            OUVIR ORAÇÃO BÍBLICA
                        </button>
                    </div>
                )}

                {loading && (
                    <div className="flex flex-col items-center p-10">
                        <div className="w-12 h-12 border-4 border-t-4 border-t-indigo-700 border-indigo-300 rounded-full animate-spin"></div>
                        <p className="mt-4 text-indigo-700 font-semibold">A preparar o seu conforto. Por favor, aguarde...</p>
                    </div>
                )}

                {outputText && (
                    <div className="output-state">
                        <p className="text-2xl font-bold text-indigo-700 text-center mb-4">{outputTitle}</p>
                        
                        <div className="max-h-80 overflow-y-auto bg-gray-50 border border-gray-200 rounded-lg p-4 mb-4 shadow-inner">
                            <p className={`text-gray-700 whitespace-pre-wrap leading-relaxed ${isAcceptance ? 'text-green-700 font-semibold' : ''}`}>
                                {outputText}
                            </p>
                        </div>
                        
                        <div className="flex justify-center mb-4">
                             <button
                                className="bg-indigo-100 hover:bg-indigo-200 text-indigo-700 font-semibold py-2 px-4 rounded-lg transition duration-150 border border-indigo-300"
                                onClick={handleReplay}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5 inline-block mr-2">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728l-1.453-1.453A7 7 0 0018 7.086l-1.547 1.547a4 4 0 01-.011 5.674l.951.951m-1.45-6.19a4 4 0 00-.011-5.674l.951-.951a9 9 0 011.45-6.19" />
                                </svg>
                                Reproduzir Áudio
                            </button>
                        </div>

                        <button
                            className="w-full bg-indigo-100 hover:bg-indigo-200 text-indigo-600 font-semibold py-3 rounded-xl transition duration-150 border border-indigo-400"
                            onClick={() => resetApp(isAcceptance)}
                        >
                            Voltar e Descrever Outro Sentimento
                        </button>
                    </div>
                )}
            </div>
            <footer className="p-4 w-full max-w-xl text-center text-white text-xs opacity-90 mt-auto">
                <p>App de Conforto e Oração. Gemini/Firebase Powered.</p>
                <p className="mt-1 opacity-90 text-sm select-all">ID do Usuário: <span className="font-mono">{userId}</span></p>
            </footer>
        </div>
    );
}
export const API_KEY = 'AIzaSyCbqhADiZjAy9PWqfCMpomDCfc_fZdMZfY';
export const API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const TEXT_MODEL = 'gemini-pro';
export const TTS_MODEL = 'gemini-pro';
export const VOICE_NAME = 'pt-BR-Standard-A';
const firebaseConfig = {
  apiKey: "AIzaSyCbqhADiZjAy9PWqfCMpomDCfc_fZdMZfY",
  authDomain: "conforto-imediato.firebaseapp.com",
  projectId: "conforto-imediato",
  storageBucket: "conforto-imediato.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abc123"
};

export default firebaseConfig;const firebaseConfig = {
  apiKey: "AIzaSyCbqhADiZjAy9PWqfCMpomDCfc_fZdMZfY",
  authDomain: "conforto-imediato.firebaseapp.com",
  projectId: "conforto-imediato",
  storageBucket: "conforto-imediato.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abc123"
};

export default firebaseConfig;