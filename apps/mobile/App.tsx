import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Linking,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import {
  initialize,
  playPCMData,
  stopPlayback,
  toggleRecording,
  useExpoTwoWayAudioEventListener,
  useMicrophonePermissions,
} from '@speechmatics/expo-two-way-audio';

// Mobile never talks to Gemini/Postgres directly, only to agent-server.
// Set these in apps/mobile/.env (see .env.example). A phone can't reach your
// machine's `localhost` — use your LAN IP (same Wi-Fi) or a tunnel / deployed URL.
const AGENT_SERVER_HTTP_URL =
  process.env.EXPO_PUBLIC_AGENT_SERVER_HTTP_URL ?? 'http://localhost:8000';
const AGENT_SERVER_WS_URL =
  process.env.EXPO_PUBLIC_AGENT_SERVER_WS_URL ?? 'ws://localhost:8000/ws/session';
const DASHBOARD_URL =
  process.env.EXPO_PUBLIC_DASHBOARD_URL ?? 'http://localhost:3000';

const SORTING_MOMENT_MS = 2200;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function registerForPushNotifications(
  onStatus: (status: string) => void
) {
  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      onStatus(`Permission denied: ${finalStatus}`);
      return;
    }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });

    const res = await fetch(`${AGENT_SERVER_HTTP_URL}/api/push-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenResponse.data }),
    });
    onStatus(res.ok ? '' : `Push registration failed: ${res.status}`);
  } catch (err) {
    onStatus(`Push error: ${String(err)}`);
  }
}

// The moment of ending: 'closing' = agent is giving its spoken recap;
// 'sorting' = words saved, extraction started — a brief honest beat before idle.
type SessionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'agent_speaking'
  | 'closing'
  | 'sorting';

/** RMS level (0..1) of a PCM16LE frame, sampled sparsely for cheapness. */
function pcmLevel(bytes: Uint8Array): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 1 < bytes.length; i += 8) {
    let s = bytes[i] | (bytes[i + 1] << 8);
    if (s >= 0x8000) s -= 0x10000;
    sum += s * s;
    n++;
  }
  if (n === 0) return 0;
  return Math.min(1, Math.sqrt(sum / n) / 9000);
}

export default function App() {
  const [state, setState] = useState<SessionState>('idle');
  const [lastUserLine, setLastUserLine] = useState('');
  const [lastAgentLine, setLastAgentLine] = useState('');
  const [pushStatus, setPushStatus] = useState('');
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const wsRef = useRef<WebSocket | null>(null);
  const stateRef = useRef<SessionState>('idle');
  const audioInitialized = useRef(false);
  const agentLineBuffer = useRef('');
  const unmounted = useRef(false);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The orb reacts to the user's voice the instant they speak — visual
  // feedback on mic input, not on model response. Masks all latency.
  const micScale = useRef(new Animated.Value(1)).current;

  const setSessionState = useCallback((s: SessionState) => {
    stateRef.current = s;
    setState(s);
  }, []);

  // ---- standby connection: opened at app launch so the first tap is instant
  const openStandbyWs = useCallback(() => {
    if (unmounted.current) return;
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;

    const ws = new WebSocket(AGENT_SERVER_WS_URL);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onmessage = (event) => {
      if (typeof event.data === 'string') {
        const payload = JSON.parse(event.data);
        if (payload.type === 'transcript') {
          if (payload.role === 'user') {
            setLastUserLine(payload.text);
            agentLineBuffer.current = '';
            setLastAgentLine('');
          } else {
            agentLineBuffer.current += payload.text;
            setLastAgentLine(agentLineBuffer.current);
          }
        } else if (payload.type === 'interrupted') {
          stopPlayback();
          if (stateRef.current === 'agent_speaking') setSessionState('listening');
        } else if (payload.type === 'turn_complete') {
          if (stateRef.current === 'agent_speaking') setSessionState('listening');
        } else if (payload.type === 'session_saved') {
          // The sorting moment: real work is starting server-side.
          toggleRecording(false);
          setSessionState('sorting');
          setTimeout(() => {
            if (!unmounted.current && stateRef.current === 'sorting') {
              setLastUserLine('');
              setLastAgentLine('');
              setSessionState('idle');
            }
          }, SORTING_MOMENT_MS);
        }
        return;
      }

      // Binary frame: 16kHz mono PCM16 audio from the agent. Keep playing
      // through 'closing' — that's the spoken recap.
      if (stateRef.current === 'listening') setSessionState('agent_speaking');
      playPCMData(new Uint8Array(event.data as ArrayBuffer));
    };

    ws.onerror = () => {
      /* onclose follows and handles state */
    };

    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      const s = stateRef.current;
      if (s === 'listening' || s === 'agent_speaking' || s === 'connecting' || s === 'closing') {
        toggleRecording(false);
        setSessionState('idle');
      }
      // Re-warm for the next tap (unless we're mid sorting-beat; its timeout
      // path lands on idle and the next effect below reconnects).
      if (!unmounted.current) {
        if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
        reconnectTimer.current = setTimeout(openStandbyWs, 1200);
      }
    };
  }, [setSessionState]);

  useExpoTwoWayAudioEventListener(
    'onMicrophoneData',
    useCallback(
      (event) => {
        const ws = wsRef.current;
        const s = stateRef.current;
        if ((s === 'listening' || s === 'agent_speaking') && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(event.data);
        }
        if (s === 'listening') {
          const level = pcmLevel(event.data);
          Animated.timing(micScale, {
            toValue: 1 + level * 0.18,
            duration: 70,
            useNativeDriver: true,
          }).start();
        }
      },
      [micScale]
    )
  );

  const startSession = useCallback(async () => {
    // Everything slow (audio init, mic permission, WS handshake) happened at
    // app open. The tap itself just starts recording and tells the server.
    if (!audioInitialized.current) {
      await initialize();
      audioInitialized.current = true;
    }
    if (!micPermission?.granted) {
      const result = await requestMicPermission();
      if (!result.granted) return;
    }

    const ws = wsRef.current;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'session_start', timezone: tz }));
      toggleRecording(true);
      setSessionState('listening');
      return;
    }

    // Standby socket wasn't ready (cold start / dropped) — connect now.
    setSessionState('connecting');
    openStandbyWs();
    const started = Date.now();
    const waitForOpen = setInterval(() => {
      const w = wsRef.current;
      if (w && w.readyState === WebSocket.OPEN) {
        clearInterval(waitForOpen);
        w.send(JSON.stringify({ type: 'session_start', timezone: tz }));
        toggleRecording(true);
        setSessionState('listening');
      } else if (Date.now() - started > 8000) {
        clearInterval(waitForOpen);
        setSessionState('idle');
      }
    }, 100);
  }, [micPermission, requestMicPermission, openStandbyWs, setSessionState]);

  const endSession = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Ask for the spoken recap; the server closes after delivering it.
      ws.send(JSON.stringify({ type: 'end_session' }));
      setSessionState('closing');
    } else {
      toggleRecording(false);
      setSessionState('idle');
    }
  }, [setSessionState]);

  useEffect(() => {
    // Off the hot path: warm up audio, mic permission, push registration,
    // and the standby socket at app open — so the first tap is instant.
    (async () => {
      if (!audioInitialized.current) {
        await initialize();
        audioInitialized.current = true;
      }
      if (!micPermission?.granted) {
        await requestMicPermission();
      }
    })();
    registerForPushNotifications(setPushStatus);
    openStandbyWs();

    // Mobile app is voice-only by design — tapping a reminder notification
    // opens the dashboard rather than any in-app screen.
    const subscription = Notifications.addNotificationResponseReceivedListener(() => {
      Linking.openURL(DASHBOARD_URL);
    });

    return () => {
      unmounted.current = true;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      subscription.remove();
      const ws = wsRef.current;
      if (ws) ws.close();
      toggleRecording(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPressOrb = () => {
    if (state === 'idle') startSession();
    else if (state === 'listening' || state === 'agent_speaking') endSession();
    // Taps during connecting/closing/sorting do nothing — those are moments.
  };

  const statusLabel: Record<SessionState, string> = {
    idle: 'Tap to talk',
    connecting: 'One sec…',
    listening: 'Listening…',
    agent_speaking: 'Speaking…',
    closing: 'Wrapping up…',
    sorting: 'Sorting your thoughts…',
  };

  const inSession = state === 'listening' || state === 'agent_speaking';

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.transcriptBox}>
        {lastUserLine ? <Text style={styles.userLine}>{lastUserLine}</Text> : null}
        {lastAgentLine ? <Text style={styles.agentLine}>{lastAgentLine}</Text> : null}
      </View>

      <Animated.View style={{ transform: [{ scale: micScale }] }}>
        <Pressable
          onPress={onPressOrb}
          style={[
            styles.orb,
            inSession && styles.orbActive,
            (state === 'closing' || state === 'sorting') && styles.orbClosing,
          ]}
        >
          <Text style={styles.orbLabel}>
            {state === 'idle' ? 'Talk' : inSession ? 'Done' : ''}
          </Text>
        </Pressable>
      </Animated.View>
      <Text style={styles.status}>{statusLabel[state]}</Text>
      {pushStatus ? <Text style={styles.debug}>{pushStatus}</Text> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAFA',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  transcriptBox: {
    position: 'absolute',
    top: 80,
    left: 24,
    right: 24,
    gap: 8,
  },
  userLine: {
    fontSize: 15,
    color: '#666',
    textAlign: 'center',
  },
  agentLine: {
    fontSize: 17,
    color: '#111',
    textAlign: 'center',
    fontWeight: '500',
  },
  orb: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#5B8CFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#5B8CFF',
    shadowOpacity: 0.4,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
  },
  orbActive: {
    backgroundColor: '#3D6CE0',
  },
  orbClosing: {
    backgroundColor: '#8FA8E8',
  },
  orbLabel: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '600',
  },
  status: {
    marginTop: 24,
    fontSize: 14,
    color: '#888',
  },
  debug: {
    position: 'absolute',
    bottom: 24,
    left: 24,
    right: 24,
    fontSize: 11,
    color: '#bbb',
    textAlign: 'center',
  },
});
