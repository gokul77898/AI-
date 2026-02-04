/**
 * chat-interface.tsx - Voice-first AI Lawyer Interface
 * 
 * ╔══════════════════════════════════════════════════════════════════════════════╗
 * ║  LATENCY-CRITICAL COMPONENT - VOICE UX GUARANTEES                           ║
 * ║                                                                              ║
 * ║  GUARANTEES:                                                                 ║
 * ║  1. Streaming text updates UI immediately (no buffering)                    ║
 * ║  2. Browser TTS starts speaking as soon as first sentence arrives           ║
 * ║  3. AbortController cancels generation instantly on user interrupt          ║
 * ║  4. Push-to-talk cancels any ongoing speech before new input                ║
 * ║  5. Language switching updates STT/TTS without latency                      ║
 * ║                                                                              ║
 * ║  ANTI-PATTERNS (DO NOT ADD):                                                ║
 * ║  - Response buffering before display                                        ║
 * ║  - Waiting for full response before TTS                                     ║
 * ║  - Blocking operations in the streaming loop                                ║
 * ║  - Heavy state updates during token processing                              ║
 * ╚══════════════════════════════════════════════════════════════════════════════╝
 */

'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Mic, Scale, Loader2, Volume2, Globe, Send } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';


// Define message type for conversation history
type Message = {
  role: 'user' | 'assistant';
  content: string;
};

// Define conversation states
type ConversationState = 'idle' | 'listening' | 'processing' | 'speaking';

// Language options
type Language = 'auto' | 'en' | 'hi' | 'kn';

// Language configuration optimized for natural voice delivery
// Uses Indian locale codes for consistent accent and pronunciation
const LANGUAGE_CONFIG: Record<Language, { label: string; sttCode: string; ttsLang: string }> = {
  auto: { label: 'Auto', sttCode: '', ttsLang: '' },
  en: { label: 'English', sttCode: 'en-IN', ttsLang: 'en-IN' },
  hi: { label: 'हिन्दी', sttCode: 'hi-IN', ttsLang: 'hi-IN' },
  kn: { label: 'ಕನ್ನಡ', sttCode: 'kn-IN', ttsLang: 'kn-IN' },
};

// Conversational fillers for natural feel
const FILLERS = ['Okay, ', 'Alright, ', 'Let me see... ', 'Right, '];

export function VideoConsultation() {
  const [isPressed, setIsPressed] = useState(false);
  const [conversationState, setConversationState] = useState<ConversationState>('idle');
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentResponse, setCurrentResponse] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [language, setLanguage] = useState<Language>('auto');
  const [textInput, setTextInput] = useState('');
  
  // Session ID for memory continuity (generated once per browser session)
  const sessionIdRef = useRef<string>('');
  
  // Initialize session ID on mount
  useEffect(() => {
    if (!sessionIdRef.current) {
      sessionIdRef.current = `session_${Date.now().toString(36)}_${Math.random().toString(36).substr(2, 9)}`;
    }
  }, []);
  
  const recognitionRef = useRef<any>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const ttsAbortControllerRef = useRef<AbortController | null>(null);
  const audioQueueRef = useRef<HTMLAudioElement[]>([]);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const isSpeakingRef = useRef(false);
  const spokenSentencesRef = useRef<Set<string>>(new Set());
  const { toast } = useToast();

  // Detect if user wants legal opinion mode
  const detectLegalOpinionMode = (text: string): boolean => {
    const triggers = ['legal opinion', 'according to law', 'what does the act say', 'as per law', 'legally speaking'];
    return triggers.some(t => text.toLowerCase().includes(t));
  };

  // Add conversational filler for natural feel
  const addFiller = (text: string): string => {
    const filler = FILLERS[Math.floor(Math.random() * FILLERS.length)];
    return filler + text;
  };

  // ═══════════════════════════════════════════════════════════════════════
  // STREAMING MESSAGE HANDLER - LATENCY CRITICAL
  // Tokens are displayed immediately. TTS starts on first sentence.
  // DO NOT add buffering, post-processing, or blocking operations.
  // ═══════════════════════════════════════════════════════════════════════
  const sendMessage = useCallback(async (message: string) => {
    setConversationState('processing');
    setIsStreaming(true);
    setCurrentResponse('');
    
    // CRITICAL: Clear spoken sentences set for new response
    spokenSentencesRef.current.clear();

    // Add user message immediately for responsive feel
    setMessages(prev => [...prev, { role: 'user', content: message }]);

    const isLegalOpinion = detectLegalOpinionMode(message);
    let fullResponse = '';
    let lastSpokenIndex = 0;
    let hasStartedSpeaking = false;

    try {
      abortControllerRef.current = new AbortController();
      
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          message,
          language,
          legalOpinionMode: isLegalOpinion,
          sessionId: sessionIdRef.current,
        }),
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) throw new Error('Failed to send message');
      
      const reader = response.body?.getReader();
      if (!reader) throw new Error('No response body');
      
      const decoder = new TextDecoder();
      
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') continue;
            
            try {
              const parsed = JSON.parse(data);
              if (parsed.token) {
                fullResponse += parsed.token;
                setCurrentResponse(fullResponse);
                
                // VOICE UX: Start speaking immediately on first sentence
                // Split by sentence boundaries and speak incrementally
                const unspokenText = fullResponse.slice(lastSpokenIndex);
                const sentenceMatch = unspokenText.match(/[.!?]\s/);
                
                if (sentenceMatch) {
                  const sentenceEndIndex = lastSpokenIndex + sentenceMatch.index! + 1;
                  const sentenceToSpeak = fullResponse.slice(lastSpokenIndex, sentenceEndIndex).trim();
                  
                  // CRITICAL: Only speak if not already spoken
                  if (sentenceToSpeak && !spokenSentencesRef.current.has(sentenceToSpeak)) {
                    spokenSentencesRef.current.add(sentenceToSpeak);
                    
                    if (!hasStartedSpeaking) {
                      hasStartedSpeaking = true;
                      // Add conversational cue for first sentence only (30% chance)
                      const withCue = (Math.random() > 0.7 && !isLegalOpinion)
                        ? addFiller(sentenceToSpeak)
                        : sentenceToSpeak;
                      speakSentence(withCue);
                    } else {
                      speakSentence(sentenceToSpeak);
                    }
                    lastSpokenIndex = sentenceEndIndex;
                  }
                }
                // Fallback: If response is getting long without sentence break, speak anyway
                else if (!hasStartedSpeaking && fullResponse.length > 60) {
                  hasStartedSpeaking = true;
                  const textToSpeak = (Math.random() > 0.7 && !isLegalOpinion)
                    ? addFiller(fullResponse)
                    : fullResponse;
                  
                  // CRITICAL: Only speak if not already spoken
                  if (!spokenSentencesRef.current.has(textToSpeak)) {
                    spokenSentencesRef.current.add(textToSpeak);
                    speakSentence(textToSpeak);
                    lastSpokenIndex = fullResponse.length;
                  }
                }
              }
            } catch {
              // Skip malformed JSON
            }
          }
        }
      }
      
      // Speak any remaining text that wasn't spoken
      if (lastSpokenIndex < fullResponse.length) {
        const remainingText = fullResponse.slice(lastSpokenIndex).trim();
        if (remainingText && !spokenSentencesRef.current.has(remainingText)) {
          spokenSentencesRef.current.add(remainingText);
          
          if (!hasStartedSpeaking) {
            const withCue = (Math.random() > 0.7 && !isLegalOpinion)
              ? addFiller(remainingText)
              : remainingText;
            speakSentence(withCue);
          } else {
            speakSentence(remainingText);
          }
        }
      }
      
      // Add final AI message to history
      setMessages(prev => [...prev, { role: 'assistant', content: fullResponse }]);
      
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        console.error('Error sending message:', error);
        toast({
          variant: 'destructive',
          title: 'Error',
          description: 'Failed to get response. Please try again.',
        });
      }
    } finally {
      setIsStreaming(false);
      setCurrentResponse('');
      if (conversationState !== 'speaking') {
        setConversationState('idle');
      }
    }
  }, [toast, language, conversationState]);

  // ═══════════════════════════════════════════════════════════════════════
  // TTS - NEURAL WITH BROWSER FALLBACK
  // Tries HF neural TTS first, falls back to browser SpeechSynthesis if unavailable.
  // ═══════════════════════════════════════════════════════════════════════
  const speakWithBrowserTTS = useCallback((text: string) => {
    if (!('speechSynthesis' in window) || !text.trim()) return;
    
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    
    if (language !== 'auto') {
      utterance.lang = LANGUAGE_CONFIG[language].ttsLang;
    }
    
    utterance.onstart = () => {
      isSpeakingRef.current = true;
      setConversationState('speaking');
    };
    
    utterance.onend = () => {
      isSpeakingRef.current = false;
      setConversationState('idle');
    };
    
    utterance.onerror = () => {
      isSpeakingRef.current = false;
      setConversationState('idle');
    };
    
    window.speechSynthesis.speak(utterance);
  }, [language]);

  const speakSentence = useCallback(async (text: string) => {
    if (!text.trim()) return;
    
    try {
      // Create new abort controller for this TTS request
      ttsAbortControllerRef.current = new AbortController();
      
      // Try neural TTS API first
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          text,
          language: language === 'auto' ? 'en' : language,
        }),
        signal: ttsAbortControllerRef.current.signal,
      });
      
      // Check if we should fall back to browser TTS
      if (!response.ok) {
        const contentType = response.headers.get('content-type');
        if (contentType?.includes('application/json')) {
          const error = await response.json();
          if (error.fallback) {
            // Fall back to browser TTS
            speakWithBrowserTTS(text);
            return;
          }
        }
        // Non-fallback error, use browser TTS anyway
        speakWithBrowserTTS(text);
        return;
      }
      
      // Get audio blob from neural TTS
      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      
      // Create audio element
      const audio = new Audio(audioUrl);
      
      audio.onloadeddata = () => {
        // Queue or play immediately
        if (isSpeakingRef.current) {
          audioQueueRef.current.push(audio);
        } else {
          playAudio(audio);
        }
      };
      
      audio.onerror = (e) => {
        console.error('Audio playback error:', e);
        URL.revokeObjectURL(audioUrl);
        // Fall back to browser TTS on audio error
        speakWithBrowserTTS(text);
      };
      
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        console.error('Neural TTS error, falling back to browser TTS:', error);
        speakWithBrowserTTS(text);
      }
    }
  }, [language, speakWithBrowserTTS]);
  
  // Play audio and handle queue
  const playAudio = useCallback((audio: HTMLAudioElement) => {
    currentAudioRef.current = audio;
    isSpeakingRef.current = true;
    setConversationState('speaking');
    
    audio.onended = () => {
      URL.revokeObjectURL(audio.src);
      isSpeakingRef.current = false;
      currentAudioRef.current = null;
      
      // Play next queued audio if exists
      if (audioQueueRef.current.length > 0) {
        const nextAudio = audioQueueRef.current.shift();
        if (nextAudio) {
          playAudio(nextAudio);
        }
      } else {
        setConversationState('idle');
      }
    };
    
    audio.play().catch(err => {
      console.error('Audio play error:', err);
      isSpeakingRef.current = false;
      setConversationState('idle');
    });
  }, []);
  
  // ═══════════════════════════════════════════════════════════════════════
  // INTERRUPT HANDLER - INSTANT CANCELLATION GUARANTEED
  // User can interrupt at any time. This stops audio, TTS, and generation.
  // ═══════════════════════════════════════════════════════════════════════
  const cancelAll = useCallback(() => {
    // GUARANTEE: Stop browser TTS immediately
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    
    // GUARANTEE: Stop current audio immediately
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current.currentTime = 0;
      URL.revokeObjectURL(currentAudioRef.current.src);
      currentAudioRef.current = null;
    }
    
    // CRITICAL: Clear all audio queue
    audioQueueRef.current.forEach(audio => {
      URL.revokeObjectURL(audio.src);
    });
    audioQueueRef.current = [];
    isSpeakingRef.current = false;
    spokenSentencesRef.current.clear();
    
    // GUARANTEE: Abort TTS API requests
    if (ttsAbortControllerRef.current) {
      ttsAbortControllerRef.current.abort();
    }
    
    // GUARANTEE: Abort LLM streaming
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    
    setConversationState('idle');
    setIsStreaming(false);
  }, []);
  
  // Setup speech recognition
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast({
        variant: 'destructive',
        title: 'Browser Not Supported',
        description: 'Speech recognition is not supported in your browser.',
      });
      return;
    }
    
    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    
    // Set STT language based on selection (auto uses browser default)
    if (language !== 'auto') {
      recognition.lang = LANGUAGE_CONFIG[language].sttCode;
    }
    
    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      if (transcript) {
        sendMessage(transcript);
      }
    };
    
    recognition.onerror = (event: any) => {
       // Graceful error handling - no interruption for common cases
       if (event.error === 'no-speech') {
         // User stayed silent - no error needed
         return;
       }
       if (event.error === 'aborted') {
         // User interrupted - expected behavior
         return;
       }
       // Only show error for actual problems
       toast({
        variant: 'destructive',
        title: 'Mic Error',
        description: 'Could not understand audio. Please try again.',
      });
      setConversationState('idle');
    };

    recognition.onend = () => {
      setConversationState('idle');
    };
    
    recognitionRef.current = recognition;

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    };
  }, [sendMessage, toast, language]);

  // Handle push-to-talk
  const handleMouseDown = () => {
    cancelAll();
    setIsPressed(true);
    setConversationState('listening');
    
    if (recognitionRef.current) {
      try {
        recognitionRef.current.start();
      } catch (e) {
        console.error('Could not start recognition', e);
      }
    }
  };
  
  const handleMouseUp = () => {
    setIsPressed(false);
    
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
  };
  
  // Handle touch events for mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    handleMouseDown();
  };
  
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    handleMouseUp();
  };
  




  // Handle text input submission
  const handleTextSubmit = useCallback((e?: React.FormEvent) => {
    e?.preventDefault();
    if (!textInput.trim() || conversationState === 'processing') return;
    
    // Cancel any ongoing speech before new input
    cancelAll();
    
    const message = textInput.trim();
    setTextInput('');
    sendMessage(message);
  }, [textInput, conversationState, cancelAll, sendMessage]);

  // Handle Enter key in text input
  const handleTextKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleTextSubmit();
    }
  }, [handleTextSubmit]);

  const getStatusText = () => {
    switch(conversationState) {
      case 'listening': return 'Listening...';
      case 'processing': return 'Thinking...';
      case 'speaking': return 'Speaking...';
      default: return 'Speak or type your question';
    }
  };

  return (
    <div className="w-full h-[75vh] flex flex-col items-center justify-center">
        <Card className="w-full h-full overflow-hidden shadow-2xl">
            <CardContent className="p-0 h-full bg-black">
              <div className="w-full h-full flex flex-col items-center justify-center text-center text-white space-y-6">
                <Scale className="h-24 w-24 text-white/80" />
                <div>
                  <h2 className="text-4xl font-bold">AI Lawyer</h2>
                  <p className="mt-2 text-lg text-white/70">
                    {getStatusText()}
                  </p>
                </div>
                
                {/* Language Selector */}
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-white/60" />
                  <Select value={language} onValueChange={(v) => setLanguage(v as Language)}>
                    <SelectTrigger className="w-28 h-8 bg-white/10 border-white/20 text-white text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                      <SelectItem value="hi">हिन्दी</SelectItem>
                      <SelectItem value="kn">ಕನ್ನಡ</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                
                {/* Live Transcript - Voice output with text as assistive aid */}
                {messages.length > 0 && (
                  <ScrollArea className="flex-grow w-full px-6 max-h-64 mb-4">
                    <div className="space-y-3">
                      {messages.map((message, index) => (
                        <div
                          key={index}
                          className={cn(
                            'flex items-start gap-2',
                            message.role === 'user' ? 'justify-end' : 'justify-start'
                          )}
                        >
                          {message.role === 'assistant' && (
                            <div className="p-1.5 rounded-full bg-secondary/20 shrink-0">
                              <Scale className="h-4 w-4 text-white/60" />
                            </div>
                          )}
                          <div
                            className={cn(
                              'max-w-[75%] rounded-lg px-3 py-2',
                              message.role === 'user'
                                ? 'bg-primary/80 text-white'
                                : 'bg-secondary/5 text-white/70'
                            )}
                          >
                            <p className="text-xs leading-relaxed opacity-90">{message.content}</p>
                          </div>
                        </div>
                      ))}
                      {isStreaming && currentResponse && (
                        <div className="flex items-start gap-2 justify-start">
                          <div className="p-1.5 rounded-full bg-secondary/20 shrink-0">
                            <Scale className="h-4 w-4 text-white/60" />
                          </div>
                          <div className="max-w-[75%] rounded-lg px-3 py-2 bg-secondary/5">
                            <p className="text-xs leading-relaxed text-white/70 opacity-90">{currentResponse}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </ScrollArea>
                )}
                
                {/* Input Controls - Voice OR Text */}
                <div className="w-full max-w-md space-y-3 px-6">
                  {/* Text Input */}
                  <form onSubmit={handleTextSubmit} className="flex gap-2">
                    <input
                      type="text"
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      onKeyDown={handleTextKeyDown}
                      placeholder="Type your question..."
                      disabled={conversationState === 'processing'}
                      className="flex-1 px-4 py-2 bg-white/10 border border-white/20 rounded-lg text-white placeholder-white/40 text-sm focus:outline-none focus:ring-2 focus:ring-white/30 disabled:opacity-50"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!textInput.trim() || conversationState === 'processing'}
                      className="rounded-lg px-4"
                    >
                      <Send size={16} />
                    </Button>
                  </form>
                  
                  {/* Push-to-talk button */}
                  <div className="flex justify-center items-center">
                    <Button
                      variant={isPressed ? 'secondary' : 'default'}
                      size="lg"
                      className="rounded-full h-16 w-16"
                      onMouseDown={handleMouseDown}
                      onMouseUp={handleMouseUp}
                      onMouseLeave={handleMouseUp}
                      onTouchStart={handleTouchStart}
                      onTouchEnd={handleTouchEnd}
                      disabled={conversationState === 'processing'}
                    >
                      {conversationState === 'processing' ? (
                        <Loader2 className="animate-spin" size={28} />
                      ) : conversationState === 'speaking' ? (
                        <Volume2 size={28} />
                      ) : (
                        <Mic size={28} />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
        </Card>
    </div>
  );
}
