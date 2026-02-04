import { NextRequest } from 'next/server';

// Force Node.js runtime for Hugging Face API calls
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Hugging Face Inference API configuration
// Note: TTS models on HF Inference API have limited availability
// Client will fall back to browser TTS if this fails
const HF_API_KEY = process.env.HF_API_KEY;

// Language-specific TTS models on HF Inference API
const TTS_MODELS: Record<string, string> = {
  en: 'facebook/mms-tts-eng',
  hi: 'facebook/mms-tts-hin',
  kn: 'facebook/mms-tts-kan',
  auto: 'facebook/mms-tts-eng',
};

export async function POST(request: NextRequest) {
  try {
    const { text, language = 'en' } = await request.json();

    if (!text || !text.trim()) {
      return new Response(JSON.stringify({ error: 'Text is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!HF_API_KEY || HF_API_KEY === 'your_huggingface_token_here') {
      // Return 501 to signal client should use browser TTS
      return new Response(JSON.stringify({ error: 'TTS service not configured', fallback: true }), {
        status: 501,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Select appropriate TTS model for language
    const model = TTS_MODELS[language] || TTS_MODELS['en'];
    const apiUrl = `https://router.huggingface.co/hf-inference/models/${model}`;

    // Call Hugging Face Inference API
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${HF_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inputs: text,
      }),
      signal: request.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Hugging Face API error:', response.status, errorText);
      
      // Handle model loading state
      if (response.status === 503) {
        return new Response(JSON.stringify({ error: 'Model is loading', fallback: true }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      // Return fallback signal for client to use browser TTS
      return new Response(JSON.stringify({ error: 'TTS generation failed', fallback: true }), {
        status: response.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Get audio bytes from response
    const audioBuffer = await response.arrayBuffer();

    // Return audio with appropriate headers
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-cache',
      },
    });

  } catch (error) {
    // Handle abort errors gracefully
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response(JSON.stringify({ error: 'Request cancelled' }), {
        status: 499,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    console.error('TTS API error:', error);
    // Return fallback signal for client to use browser TTS
    return new Response(JSON.stringify({ error: 'Internal server error', fallback: true }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
