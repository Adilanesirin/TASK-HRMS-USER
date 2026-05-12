import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  StatusBar,
  Dimensions,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { CameraView, useCameraPermissions, CameraView as CameraViewType } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width } = Dimensions.get('window');
const FRAME = width * 0.88;
const RESULT_DISPLAY_MS = 4500;

const BASE = 'https://hrms.imcbs.com/api';

type Props = {
  route: { params: { username: string; token: string } };
  navigation: any;
};

type KioskState = 'idle' | 'scanning' | 'success' | 'error' | 'already_punched';

type PunchResult = {
  employeeName: string;
  punchType: 'in' | 'out';
  time: string;
};

export default function PunchScreen({ route, navigation }: Props) {
  const { refresh: initialRefresh } = route.params;
  const [token, setToken] = useState(route.params.token);
  const refreshRef        = useRef(initialRefresh as string);
  const insets            = useSafeAreaInsets();

  const [permission, requestPermission] = useCameraPermissions();
  const [kioskState, setKioskState]     = useState<KioskState>('idle');
  const [result, setResult]             = useState<PunchResult | null>(null);
  const [errorMsg, setErrorMsg]         = useState('');
  const [currentTime, setCurrentTime]   = useState(new Date());
  const [countdown, setCountdown]       = useState<number | null>(null);

  // Admin modal
  const [logoutModalVisible, setLogoutModalVisible] = useState(false);
  const [adminModalVisible, setAdminModalVisible] = useState(false);
  const [adminUsername, setAdminUsername]           = useState('');
  const [adminPassword, setAdminPassword]           = useState('');
  const [adminError, setAdminError]                 = useState(false);
  const [adminLoading, setAdminLoading]             = useState(false);

  // Animations
  const scanLineAnim  = useRef(new Animated.Value(0)).current;
  const scanLoop      = useRef<Animated.CompositeAnimation | null>(null);
  const resultScale   = useRef(new Animated.Value(0.88)).current;
  const resultOpacity = useRef(new Animated.Value(0)).current;
  const cameraRef     = useRef<CameraViewType>(null);
  const resetTimer    = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    return () => {
      scanLoop.current?.stop();
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  const timeStr = currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateStr = currentTime.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const scanLineY = scanLineAnim.interpolate({ inputRange: [0, 1], outputRange: [0, FRAME - 2] });

const isProcessing = useRef(false);   // ← add this ref near other refs

const resetToIdle = useCallback(() => {
  if (resetTimer.current) clearTimeout(resetTimer.current);
  isProcessing.current = false;        // ← unlock
  setKioskState('idle');
  setResult(null);
  setErrorMsg('');
  resultScale.setValue(0.88);
  resultOpacity.setValue(0);
}, [resultOpacity, resultScale]);

  // ── Token refresh ───────────────────────────────────────
  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    try {
      const res  = await fetch(`${BASE}/token/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: refreshRef.current }),
      });
      if (!res.ok) return null;
      const data    = await res.json();
      const newToken = data.access;
      setToken(newToken);
      const raw     = await AsyncStorage.getItem('session');
      if (raw) {
        const session = JSON.parse(raw);
        await AsyncStorage.setItem('session', JSON.stringify({ ...session, token: newToken }));
      }
      return newToken;
    } catch {
      return null;
    }
  }, []);

  const showResultCard = useCallback(() => {
    Animated.parallel([
      Animated.spring(resultScale,   { toValue: 1, tension: 60, friction: 7, useNativeDriver: true }),
      Animated.timing(resultOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
    resetTimer.current = setTimeout(resetToIdle, RESULT_DISPLAY_MS);
  }, [resultOpacity, resultScale, resetToIdle]);

  const startScanAnim = () => {
    scanLoop.current = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, { toValue: 1, duration: 1400, useNativeDriver: true }),
        Animated.timing(scanLineAnim, { toValue: 0, duration: 0,    useNativeDriver: true }),
      ])
    );
    scanLoop.current.start();
  };

  const stopScanAnim = () => {
    scanLoop.current?.stop();
    scanLineAnim.setValue(0);
  };

  // ── Core kiosk scan ─────────────────────────────────────
  const handleScan = async () => {
  if (isProcessing.current) return;   // ← use ref, not state (state update is async)
  isProcessing.current = true;        // ← lock immediately, synchronously
  setKioskState('scanning');
  startScanAnim();

    setCountdown(3);
    await new Promise(res => setTimeout(res, 400));
    setCountdown(2);
    await new Promise(res => setTimeout(res, 400));
    setCountdown(1);
    await new Promise(res => setTimeout(res, 300));
    setCountdown(null);

    try {
      const photo = await cameraRef.current?.takePictureAsync({
      quality: 0.8,          // match registration quality
      skipProcessing: false, // fix iOS rotation/EXIF so face isn't sideways
      shutterSound: false,
    });
      if (!photo?.uri) throw new Error('Camera capture failed');

      const fd = new FormData();
      fd.append('image', { uri: photo.uri, type: 'image/jpeg', name: 'face.jpg' } as any);

      const controller = new AbortController();
      const timeoutId  = setTimeout(() => controller.abort(), 40000);

      let res: Response;
      try {
        res = await fetch(`${BASE}/attendance/face/auto-punch/`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
          signal: controller.signal,
        });
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);
        if (fetchErr?.name === 'AbortError') throw new Error('Server is taking too long. Please try again.');
        throw fetchErr;
      }
      clearTimeout(timeoutId);

      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        const raw = await res.text();
        console.log('NON-JSON response:', res.status, raw.slice(0, 400));
        throw new Error(`Server returned ${res.status} — not JSON. Verify the API URL is correct.`);
      }

      let data = await res.json();
      console.log('KIOSK-PUNCH:', res.status, data);

      // ── Auto-refresh on 401 expired token, then retry once ──
      if (res.status === 401) {
        const newToken = await refreshAccessToken();
        if (!newToken) {
          await AsyncStorage.removeItem('session');
          navigation.replace('Login');
          return;
        }
        const fd2 = new FormData();
        fd2.append('image', { uri: photo.uri, type: 'image/jpeg', name: 'face.jpg' } as any);
        res  = await fetch(`${BASE}/attendance/face/auto-punch/`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${newToken}` },
          body: fd2,
        });
        data = await res.json();
        console.log('KIOSK-PUNCH (retry):', res.status, data);
      }

      if (res.status === 400 && data?.error) {
        stopScanAnim();
        setErrorMsg(data.error);
        setKioskState('already_punched');
        showResultCard();
        return;
      }

      if (!res.ok) {
        throw new Error(data?.error ?? data?.detail ?? data?.message ?? `Error ${res.status}`);
      }

      const employeeName =
        data?.matched_user?.full_name ??
        data?.matched_user?.username ??
        data?.employee_name ??
        data?.name ??
        'Employee';

      const rawPunch = data?.punch ?? data?.punch_type ?? '';
      const punchType: 'in' | 'out' = rawPunch === 'checked_out' || rawPunch === 'out' ? 'out' : 'in';

      const timeField = punchType === 'in'
        ? data?.attendance?.check_in_time
        : data?.attendance?.check_out_time;
      const punchTime = timeField
        ? new Date(timeField).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
        : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });

      stopScanAnim();
      setResult({ employeeName, punchType, time: punchTime });
      setKioskState('success');
      showResultCard();

    } catch (e: any) {
    setCountdown(null);
    stopScanAnim();
    setErrorMsg(e?.message ?? 'Could not recognise face. Please try again.');
    setKioskState('error');
    showResultCard();
    // After RESULT_DISPLAY_MS the resetToIdle call will set isProcessing=false.
    // But if showResultCard's timer was already cleared, force-unlock here:
    resetTimer.current = setTimeout(resetToIdle, RESULT_DISPLAY_MS);
  }
  };

  // ── Admin modal ──────────────────────────────────────────
  const handleAdminSubmit = async () => {
    if (!adminUsername || !adminPassword) return;
    setAdminLoading(true);
    setAdminError(false);
    try {
      const session  = await AsyncStorage.getItem('session');
      const clientId = session ? JSON.parse(session).clientId : '';
      const res = await fetch(`${BASE}/login/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, username: adminUsername, password: adminPassword }),
      });
      if (!res.ok) { setAdminError(true); return; }
      const data       = await res.json();
      const adminToken = data?.access ?? data?.token ?? '';
      closeAdminModal();
      navigation.navigate('Admin', { adminToken });
    } catch {
      setAdminError(true);
    } finally {
      setAdminLoading(false);
    }
  };

  const closeAdminModal = () => {
    setAdminModalVisible(false);
    setAdminUsername('');
    setAdminPassword('');
    setAdminError(false);
  };

  // ── Permission gate ──────────────────────────────────────
  if (!permission) return <View style={styles.container} />;

  if (!permission.granted) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <StatusBar barStyle="dark-content" backgroundColor="#f5f5f5" translucent={false} />
        <View style={styles.permissionBox}>
          <Text style={styles.permIcon}>📷</Text>
          <Text style={styles.permTitle}>Camera Access Needed</Text>
          <Text style={styles.permSub}>Face punch-in requires your camera</Text>
          <TouchableOpacity style={styles.allowBtn} onPress={requestPermission}>
            <Text style={styles.allowBtnText}>ALLOW CAMERA</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const isScanning       = kioskState === 'scanning';
  const isSuccess        = kioskState === 'success';
  const isError          = kioskState === 'error';
  const isAlreadyPunched = kioskState === 'already_punched';
  const isResult         = isSuccess || isError || isAlreadyPunched;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#f5f5f5" translucent={false} />

      {/* ── Top bar ── */}
      <View style={styles.topRow}>
        <View>
          <Text style={styles.screenTitle}>FACE PUNCH</Text>
          <Text style={styles.screenSub}>KIOSK MODE</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity style={styles.adminBtn} onPress={() => setAdminModalVisible(true)}>
            <Text style={styles.adminBtnText}>Admin</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.logoutBtn}
            onPress={() => setLogoutModalVisible(true)}
          >
            <Text style={styles.logoutBtnText}>⏻</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── Clock card ── */}
      <View style={styles.clockCard}>
        {[80, 58, 38].map((r, i) => (
          <View key={i} pointerEvents="none" style={{
            position: 'absolute', top: -r, right: -r,
            width: r * 2, height: r * 2, borderRadius: r,
            borderWidth: 1,
            borderColor: `rgba(255,255,255,${0.06 + i * 0.04})`,
          }} />
        ))}
        <View style={styles.clockCardInner}>
          <View>
            <Text style={styles.clockLabel}>CURRENT TIME</Text>
            <Text style={styles.clockTime}>{timeStr}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.clockLabel}>DATE</Text>
            <Text style={styles.clockDate}>{dateStr}</Text>
          </View>
        </View>
      </View>

      {/* ── Camera section ── */}
      <View style={styles.cameraSection}>
        <Text style={styles.cameraLabel}>
          {isScanning ? 'Scanning… please hold still' : 'Look into the camera to punch in / out'}
        </Text>

        <View style={styles.cameraWrapper}>
          <View style={[
            styles.cameraFrame,
            isSuccess        && styles.cameraFrameGreen,
            isError          && styles.cameraFrameRed,
            isAlreadyPunched && styles.cameraFrameAmber,
          ]}>
            <CameraView ref={cameraRef} style={styles.camera} facing="front" />

            {/* Corner brackets */}
            {([
              { top: 10, left: 10 },
              { top: 10, right: 10 },
              { bottom: 10, left: 10 },
              { bottom: 10, right: 10 },
            ] as const).map((pos, i) => {
              const isRight  = 'right'  in pos;
              const isBottom = 'bottom' in pos;
              return (
                <View key={i} style={[styles.bracket, pos]}>
                  <View style={[
                    styles.bH,
                    isBottom ? { bottom: 0, top: undefined } : { top: 0 },
                    isRight  ? { right: 0, left: undefined } : { left: 0 },
                    isSuccess && styles.bGreen,
                    isError   && styles.bRed,
                  ]} />
                  <View style={[
                    styles.bV,
                    isBottom ? { bottom: 0, top: undefined } : { top: 0 },
                    isRight  ? { right: 0, left: undefined } : { left: 0 },
                    isSuccess && styles.bGreen,
                    isError   && styles.bRed,
                  ]} />
                </View>
              );
            })}

            {/* Scan line */}
            {isScanning && (
              <Animated.View style={[styles.scanLine, { transform: [{ translateY: scanLineY }] }]} />
            )}

            {/* Scanning overlay */}
            {isScanning && (
              <View style={styles.scanOverlay}>
                {countdown !== null ? (
                  <Text style={{ color: '#fff', fontSize: 72, fontWeight: '900' }}>{countdown}</Text>
                ) : (
                  <ActivityIndicator color="#fff" size="large" />
                )}
                <Text style={styles.scanOverlayText}>
                  {countdown !== null ? 'Hold still…' : 'Identifying face…'}
                </Text>
              </View>
            )}
          </View>

          {/* Floating result card */}
          {isResult && (
            <Animated.View style={[
              styles.resultCard,
              isSuccess ? styles.resultCardSuccess : styles.resultCardError,
              { opacity: resultOpacity, transform: [{ scale: resultScale }] },
            ]}>
              {isSuccess && result ? (
                <>
                  <View style={styles.resultHeader}>
                    <View style={styles.resultIconCircle}>
                      <Text style={styles.resultIcon}>✓</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.resultName}>{result.employeeName}</Text>
                      <Text style={styles.resultSub}>
                        Punched {result.punchType === 'in' ? 'IN' : 'OUT'} at {result.time}
                      </Text>
                    </View>
                    <View style={[
                      styles.punchTypeBadge,
                      result.punchType === 'in' ? styles.badgeIn : styles.badgeOut,
                    ]}>
                      <Text style={[
                        styles.punchTypeBadgeText,
                        result.punchType === 'out' && { color: '#3b82f6' },
                      ]}>
                        {result.punchType === 'in' ? '● IN' : '● OUT'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.resultHint}>Resetting in {RESULT_DISPLAY_MS / 1000}s…</Text>
                </>
              ) : isAlreadyPunched ? (
                <>
                  <View style={styles.resultHeader}>
                    <View style={[styles.resultIconCircle, { backgroundColor: '#f59e0b' }]}>
                      <Text style={styles.resultIcon}>!</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.resultName, { color: '#f59e0b' }]}>Already Punched</Text>
                      <Text style={styles.resultSub}>{errorMsg}</Text>
                    </View>
                  </View>
                  <TouchableOpacity style={[styles.retryBtn, { backgroundColor: '#f59e0b' }]} onPress={resetToIdle}>
                    <Text style={styles.retryBtnText}>OK</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <View style={styles.resultHeader}>
                    <View style={[styles.resultIconCircle, styles.resultIconCircleRed]}>
                      <Text style={styles.resultIcon}>✗</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.resultName, { color: '#ef4444' }]}>Face Not Recognised</Text>
                      <Text style={styles.resultSub}>{errorMsg || 'Please try again'}</Text>
                    </View>
                  </View>
                  <TouchableOpacity style={styles.retryBtn} onPress={resetToIdle}>
                    <Text style={styles.retryBtnText}>TRY AGAIN</Text>
                  </TouchableOpacity>
                </>
              )}
            </Animated.View>
          )}
        </View>

        {/* Status row */}
        <View style={styles.statusRow}>
          <View style={[
            styles.statusDot,
            isScanning       && styles.dotAmber,
            isSuccess        && styles.dotGreen,
            isError          && styles.dotRed,
            isAlreadyPunched && styles.dotAmber,
          ]} />
          <Text style={[
            styles.statusText,
            isSuccess        && styles.statusGreen,
            isError          && styles.statusRed,
            isAlreadyPunched && { color: '#f59e0b' },
          ]}>
            {kioskState === 'idle'            && 'Ready · Tap below to scan'}
            {kioskState === 'scanning'        && 'Face detection in progress…'}
            {kioskState === 'success'         && `Punch recorded for ${result?.employeeName}`}
            {kioskState === 'error'           && 'Recognition failed'}
            {kioskState === 'already_punched' && 'Attendance already recorded today'}
          </Text>
        </View>
      </View>

      {/* ── Scan button ── */}
      <TouchableOpacity
        style={[styles.scanBtn, (isScanning || isResult) && styles.scanBtnMuted]}
        onPress={handleScan}
        disabled={isScanning || isResult}
        activeOpacity={0.85}
      >
        {isScanning
          ? <ActivityIndicator color="#fff" />
          : <Text style={styles.scanBtnText}>
              {isResult ? '⏳  Please wait…' : '📷  SCAN FACE'}
            </Text>
        }
      </TouchableOpacity>

      {/* ── Footer ── */}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Text style={styles.footerText}>Powered by IMCBS LLP</Text>
      </View>

      {/* ── Admin modal ── */}
      <Modal visible={adminModalVisible} transparent animationType="fade" onRequestClose={closeAdminModal}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom + 12, 40) }]}>
            <Text style={styles.modalTitle}>Admin Access</Text>
            <Text style={styles.modalSub}>Enter admin credentials to continue</Text>
            <TextInput
              style={[styles.modalInput, adminError && styles.modalInputError]}
              placeholder="Username"
              placeholderTextColor="#aaa"
              autoCapitalize="none"
              autoCorrect={false}
              value={adminUsername}
              onChangeText={t => { setAdminUsername(t); setAdminError(false); }}
            />
            <TextInput
              style={[styles.modalInput, adminError && styles.modalInputError]}
              placeholder="Password"
              placeholderTextColor="#aaa"
              secureTextEntry
              value={adminPassword}
              onChangeText={t => { setAdminPassword(t); setAdminError(false); }}
              onSubmitEditing={handleAdminSubmit}
            />
            {adminError && <Text style={styles.modalErrorText}>Invalid credentials</Text>}
            <TouchableOpacity
              style={[styles.modalBtn, adminLoading && { opacity: 0.6 }]}
              onPress={handleAdminSubmit}
              disabled={adminLoading}
            >
              {adminLoading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.modalBtnText}>CONTINUE</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCancel} onPress={closeAdminModal}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Logout Confirm Modal ── */}
      <Modal visible={logoutModalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.logoutCard}>
            <Text style={styles.modalTitle}>Logout</Text>
            <Text style={styles.modalSub}>Are you sure you want to logout?</Text>
            <TouchableOpacity
              style={styles.modalBtn}
              onPress={async () => {
                setLogoutModalVisible(false);
                await AsyncStorage.removeItem('session');
                navigation.replace('Login');
              }}
            >
              <Text style={styles.modalBtnText}>LOGOUT</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancel}
              onPress={() => setLogoutModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
    paddingHorizontal: 20,
    // paddingTop removed — handled via insets.top dynamically
  },

  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    marginTop: 8,
  },
  screenTitle: { fontSize: 18, fontWeight: '800', color: '#111' },
  screenSub:   { fontSize: 10, fontWeight: '700', color: '#aaa', letterSpacing: 1.5, marginTop: 1 },
  adminBtn: {
    backgroundColor: '#111', borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 7,
  },
  adminBtnText: { color: '#fff', fontSize: 12, fontWeight: '700', letterSpacing: 0.8 },
  logoutBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#111', alignItems: 'center', justifyContent: 'center',
  },
  logoutBtnText: { color: '#fff', fontSize: 16, lineHeight: 18 },

  clockCard: {
    backgroundColor: '#111', borderRadius: 20,
    paddingHorizontal: 20, paddingVertical: 16,
    marginBottom: 14, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22, shadowRadius: 20, elevation: 12,
  },
  clockCardInner: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  clockLabel: {
    fontSize: 9, fontWeight: '700',
    color: 'rgba(255,255,255,0.3)', letterSpacing: 1.2, marginBottom: 3,
  },
  clockTime: { fontSize: 26, fontWeight: '800', color: '#fff', letterSpacing: 0.5 },
  clockDate: { fontSize: 11, color: 'rgba(255,255,255,0.5)', textAlign: 'right' },

  cameraSection: { alignItems: 'center', flex: 1 },
  cameraLabel: {
    fontSize: 12, color: '#777', marginBottom: 10,
    fontWeight: '500', textAlign: 'center',
  },
  cameraWrapper: { width: FRAME, position: 'relative' },
  cameraFrame: {
    width: FRAME, height: FRAME * 1.3, borderRadius: 20,
    overflow: 'hidden', backgroundColor: '#222',
    borderWidth: 2, borderColor: 'transparent',
  },
  cameraFrameGreen: { borderColor: '#22c55e' },
  cameraFrameRed:   { borderColor: '#ef4444' },
  cameraFrameAmber: { borderColor: '#f59e0b' },
  camera: { ...StyleSheet.absoluteFillObject },

  bracket: { position: 'absolute', width: 28, height: 28 },
  bH: { position: 'absolute', top: 0, width: 28, height: 3, backgroundColor: '#fff', borderRadius: 2 },
  bV: { position: 'absolute', width: 3, height: 28, backgroundColor: '#fff', borderRadius: 2 },
  bGreen: { backgroundColor: '#22c55e' },
  bRed:   { backgroundColor: '#ef4444' },

  scanLine: {
    position: 'absolute', left: 0, right: 0, top: 0,
    height: 2, backgroundColor: 'rgba(255,255,255,0.5)',
  },
  scanOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center', gap: 12,
  },
  scanOverlayText: { color: '#fff', fontSize: 14, fontWeight: '600', letterSpacing: 0.5 },

  resultCard: {
    position: 'absolute', bottom: -14, left: 0, right: 0,
    borderRadius: 16, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18, shadowRadius: 20, elevation: 12, zIndex: 10,
  },
  resultCardSuccess: { backgroundColor: '#fff' },
  resultCardError:   { backgroundColor: '#fff5f5' },

  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  resultIconCircle: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#22c55e', alignItems: 'center', justifyContent: 'center',
  },
  resultIconCircleRed: { backgroundColor: '#ef4444' },
  resultIcon: { color: '#fff', fontSize: 20, fontWeight: '800' },
  resultName: { fontSize: 15, fontWeight: '800', color: '#111', marginBottom: 2 },
  resultSub:  { fontSize: 11, color: '#888', fontWeight: '500' },
  resultHint: { fontSize: 10, color: '#bbb', textAlign: 'right', marginTop: 2 },

  punchTypeBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  badgeIn:  { backgroundColor: 'rgba(34,197,94,0.12)' },
  badgeOut: { backgroundColor: 'rgba(59,130,246,0.12)' },
  punchTypeBadgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8, color: '#22c55e' },

  retryBtn: {
    backgroundColor: '#111', borderRadius: 10,
    paddingVertical: 10, alignItems: 'center', marginTop: 4,
  },
  retryBtnText: { color: '#fff', fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },

  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 28 },
  statusDot:   { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ccc' },
  dotAmber:    { backgroundColor: '#f59e0b' },
  dotGreen:    { backgroundColor: '#22c55e' },
  dotRed:      { backgroundColor: '#ef4444' },
  statusText:  { fontSize: 12, color: '#999', fontWeight: '500' },
  statusGreen: { color: '#22c55e' },
  statusRed:   { color: '#ef4444' },

  scanBtn: {
    backgroundColor: '#111', borderRadius: 18, height: 58,
    alignItems: 'center', justifyContent: 'center',
    marginTop: -10, marginBottom: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2, shadowRadius: 14, elevation: 8,
  },
  scanBtnMuted: { backgroundColor: '#555', shadowOpacity: 0, elevation: 0 },
  scanBtnText:  { color: '#fff', fontSize: 14, fontWeight: '800', letterSpacing: 2 },

  footer: { alignItems: 'center', paddingBottom: 20 },
  footerText: { fontSize: 11, fontWeight: '700', color: '#9d9b9b', letterSpacing: 2 },

  permissionBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  permIcon:  { fontSize: 48, marginBottom: 8 },
  permTitle: { fontSize: 18, fontWeight: '700', color: '#111' },
  permSub:   { fontSize: 13, color: '#888', marginBottom: 8 },
  allowBtn:  { backgroundColor: '#000', borderRadius: 14, paddingHorizontal: 28, paddingVertical: 14 },
  allowBtnText: { color: '#fff', fontSize: 13, fontWeight: '800', letterSpacing: 1.5 },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  logoutCard: {
    position: 'absolute',
    alignSelf: 'center',
    top: '40%',
    backgroundColor: '#fff',
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 28,
    width: '78%',
  },
  modalCard: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 24, paddingTop: 28,
    // paddingBottom handled dynamically with insets.bottom
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#111', marginBottom: 4 },
  modalSub:   { fontSize: 13, color: '#999', marginBottom: 22 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#e5e5e5', borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: Platform.OS === 'android' ? 10 : 13,
    fontSize: 15, color: '#111', marginBottom: 6,
    includeFontPadding: false,
  },
  modalInputError: { borderColor: '#ef4444' },
  modalErrorText:  { fontSize: 12, color: '#ef4444', marginBottom: 10, marginLeft: 4 },
  modalBtn: {
    backgroundColor: '#000', borderRadius: 14, height: 52,
    alignItems: 'center', justifyContent: 'center', marginTop: 14,
  },
  modalBtnText:    { color: '#fff', fontSize: 14, fontWeight: '800', letterSpacing: 2 },
  modalCancel:     { alignItems: 'center', marginTop: 14, paddingBottom: 4 },
  modalCancelText: { fontSize: 13, color: '#999', fontWeight: '500' },
});