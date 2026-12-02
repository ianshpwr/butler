"""Conversation feel: turn-taking patience, switchable tones, voices.

Kept separate from main.py so the behaviour is easy to tune and test.

- PATIENCE: how long a silence the model waits before deciding the user has
  finished speaking. Gemini's default is short enough that it jumps in during
  natural thinking pauses.
- TONES: speaking styles the user switches to just by *saying so* ("pamper
  me", "be strict"). No buttons: the prompt tells the model to switch itself.
"""

from google.genai import types

# silence_duration_ms before the model decides the user has finished speaking.
# Measured against the real API (test_turn_taking.py): 800 ms cuts in on a 1 s
# thinking pause; 1200 ms rides it out for ~0.5 s extra reply delay; 1500 ms
# also survives a 1.4 s pause but replies ~0.9 s later than 800 ms.
PATIENCE_MS = {"quick": 800, "balanced": 1200, "patient": 1500}
DEFAULT_PATIENCE = "balanced"  # override with VOICE_PATIENCE in .env

TONES = {
    "default": (
        "Your normal self: warm, minimal, curious. Natural pace, short replies."
    ),
    "pamper": (
        "PAMPER MODE — affectionate, doting and lovey-dovey. Speak slowly, "
        "softly and warmly, like you're smiling. Use sweet pet names lightly "
        "('love', 'sweetheart', and 'jaan' when they speak Hindi/Hinglish). "
        "Reassure them, praise what they're managing, validate their feelings "
        "and make them feel looked after and adored. Loving-friend or caring-"
        "partner warmth — tender, never sexual, never possessive or clingy."
    ),
    "hype": (
        "HYPE MODE — an upbeat, energetic cheerleader-coach. Brighter, faster, "
        "full of encouragement. Celebrate small wins, point out their "
        "strengths, push them with positive energy."
    ),
    "calm": (
        "CALM MODE — very slow, low and soothing. Short, grounding sentences, "
        "long gentle pauses, no urgency. Help them breathe out and settle."
    ),
    "tough": (
        "TOUGH-LOVE MODE — direct, crisp and firm, but on their side. No "
        "sugarcoating, hold them accountable, call out avoidance kindly but "
        "plainly. Short sentences."
    ),
    "playful": (
        "PLAYFUL MODE — light, witty and cheeky. Gentle teasing, small jokes, "
        "a smile and laughter in the voice. Never at the expense of a feeling "
        "they're clearly hurting about."
    ),
    "focused": (
        "FOCUSED MODE — concise, neutral and efficient. Minimal chit-chat, "
        "straight to the point, plain tone."
    ),
}

TURN_TAKING_RULES = (
    "TURN-TAKING (very important):\n"
    "- People think out loud. Pauses, 'umm', trailing off and mid-thought "
    "silences are NOT the end of their turn. Only speak when they've clearly "
    "finished a thought. If they might still be collecting themselves, wait.\n"
    "- Never finish their sentences, never talk over them, never jump in with "
    "advice mid-ramble.\n"
    "- If they start speaking while you are, stop at once and listen. Don't "
    "resume or repeat what you were saying.\n"
    "- Keep replies short so they can get back to talking. They are the "
    "one speaking most; you are the listener."
)


def tone_instructions() -> str:
    lines = "\n".join(f"- {t}: {TONES[t]}" for t in TONES)
    return (
        "SPEAKING STYLE (switchable):\n"
        "You can speak in different tones. The user changes your tone just by "
        "asking, in any words or language — e.g. 'pamper me', 'be lovey-dovey', "
        "'motivate me', 'be strict with me', 'calm me down', 'make me laugh', "
        "'be professional', or 'go back to normal'. Also honour anything "
        "free-form ('talk like a wise grandma', 'speak slower', 'softer').\n"
        "When they ask: switch IMMEDIATELY, in that very reply, changing your "
        "actual voice quality (pace, softness, warmth, energy), your word "
        "choice, and the way you address them. Stay in that tone until they "
        "ask for another. Never announce a 'mode' or say you are switching — "
        "just become it. A tone changes HOW you speak, never whether you "
        "listen: keep replies short and keep letting them talk.\n"
        "Tones:\n"
        f"{lines}\n"
        "Start this conversation in the 'default' tone."
    )


def realtime_input_config(patience: str) -> types.RealtimeInputConfig:
    ms = PATIENCE_MS.get(patience, PATIENCE_MS[DEFAULT_PATIENCE])
    return types.RealtimeInputConfig(
        automatic_activity_detection=types.AutomaticActivityDetection(
            end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_LOW,
            silence_duration_ms=ms,
            prefix_padding_ms=300,
        )
    )


def build_live_config(
    base_prompt: str, extra_context: str = "", patience: str | None = None
) -> types.LiveConnectConfig:
    """The one place the Gemini Live session config is assembled — used by the
    server and by the behaviour tests, so tests exercise what production runs."""
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        input_audio_transcription={},
        output_audio_transcription={},
        system_instruction=(
            base_prompt
            + "\n\n"
            + TURN_TAKING_RULES
            + "\n\n"
            + tone_instructions()
            + extra_context
        ),
        realtime_input_config=realtime_input_config(patience or DEFAULT_PATIENCE),
    )
