import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  Dimensions,
  StatusBar,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Platform,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width } = Dimensions.get('window');
const BASE_URL = 'https://hrms.imcbs.com/api';

type Props = {
  navigation: any;
  route: { params?: { adminToken?: string } };
};

type User = {
  id: string;
  username: string;
  role: string;
  photoStatus: boolean;
};

const authHeader = (token: string) => ({ Authorization: `Bearer ${token}` });

// ── API ────────────────────────────────────────────────────

const fetchUsers = async (token: string): Promise<User[]> => {
  const res = await fetch(`${BASE_URL}/users/`, { headers: authHeader(token) });
  if (!res.ok) throw new Error(`Failed to fetch users (${res.status})`);
  const data = await res.json();
  const list: any[] = Array.isArray(data) ? data : (data.results ?? []);
  return list.map((u: any) => ({
    id:          String(u.id),
    username:    u.username ?? u.name ?? `User ${u.id}`,
    role:        u.role ?? u.designation ?? 'Employee',
    photoStatus: false,
  }));
};

const fetchFaceStatuses = async (token: string): Promise<Record<string, boolean>> => {
  const res = await fetch(`${BASE_URL}/attendance/face/face-status/`, { headers: authHeader(token) });
  if (!res.ok) throw new Error(`Failed to fetch face statuses (${res.status})`);
  const data = await res.json();
  const map: Record<string, boolean> = {};
  const ids: any[] = data?.face_registered_user_ids ?? [];
  ids.forEach((id: any) => { map[String(id)] = true; });
  return map;
};

const buildUserList = (userList: User[], statusMap: Record<string, boolean>): User[] =>
  userList.map(u => ({ ...u, photoStatus: statusMap[u.id] ?? false }));

const registerFace = async (token: string, userId: string, imageUri: string): Promise<void> => {
  const compressed = await ImageManipulator.manipulateAsync(
    imageUri,
    [{ resize: { width: 640 } }],
    { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
  );
  const formData = new FormData();
  formData.append('user_id', userId);
  formData.append('image', { uri: compressed.uri, name: `face_${userId}.jpg`, type: 'image/jpeg' } as any);

const res = await fetch(`${BASE_URL}/attendance/face/register-face/`, {
  method:  'POST',
  headers: authHeader(token),
  body:    formData,
});

// ← catch 502/non-JSON response same as punch screen does
const contentType = res.headers.get('content-type') ?? '';
if (!contentType.includes('application/json') && !res.ok) {
  throw new Error(`Server error (${res.status}) — the server crashed processing the image. Try a clearer photo in better lighting.`);
}

if (!res.ok) {
  const errText = await res.text().catch(() => '');
  throw new Error(`Registration failed (${res.status}): ${errText}`);
}
};

// ── Component ──────────────────────────────────────────────
export default function AdminScreen({ navigation, route }: Props) {
  const adminToken = route?.params?.adminToken ?? '';
  const insets     = useSafeAreaInsets();

  const [users, setUsers]           = useState<User[]>([]);
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError]           = useState<string | null>(null);
  const [capturing, setCapturing]   = useState<string | null>(null);

  // Modal
  const [modalVisible, setModalVisible]   = useState(false);
  const [modalLoading, setModalLoading]   = useState(false);
  const [selectedUser, setSelectedUser]   = useState<User | null>(null);
  const [registering, setRegistering]     = useState(false);
  const [pendingUsers, setPendingUsers]   = useState<User[]>([]);

  // ── Load / refresh from server ─────────────────────────
  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setError(null);
      const [userList, statusMap] = await Promise.all([
        fetchUsers(adminToken),
        fetchFaceStatuses(adminToken),
      ]);
      setUsers(buildUserList(userList, statusMap));
    } catch (e: any) {
      setError(e?.message ?? 'Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [adminToken]);

  useEffect(() => { loadData(); }, [loadData]);

  const onRefresh = () => { setRefreshing(true); loadData(); };

  // ── Derived ────────────────────────────────────────────
  const registeredUsers = users.filter(u => u.photoStatus);
  const totalUsers      = users.length;
  const registeredCount = registeredUsers.length;
  const pendingCount    = totalUsers - registeredCount;

  // ── Open modal ─────────────────────────────────────────
  const openModal = async () => {
    setModalVisible(true);
    setSelectedUser(null);
    setModalLoading(true);
    try {
      const [userList, statusMap] = await Promise.all([
        fetchUsers(adminToken),
        fetchFaceStatuses(adminToken),
      ]);
      const all    = buildUserList(userList, statusMap);
      const sorted = [
        ...all.filter(u => !u.photoStatus),
        ...all.filter(u =>  u.photoStatus),
      ];
      setPendingUsers(sorted);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Failed to load users');
      setModalVisible(false);
    } finally {
      setModalLoading(false);
    }
  };

  const closeModal = () => {
    if (registering) return;
    setModalVisible(false);
    setSelectedUser(null);
    setPendingUsers([]);
  };

  // ── Register face from modal ───────────────────────────
  const handleRegister = async () => {
    if (!selectedUser) {
      Alert.alert('No user selected', 'Please select a user first.');
      return;
    }
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Denied', 'Camera access is required.');
      return;
    }

    setRegistering(true);
    try {
     const result = await ImagePicker.launchCameraAsync({
      mediaTypes:    ['images'],
      allowsEditing: false,
      quality:       0.5,   // ← lower quality = smaller file = server won't crash processing it
      cameraType:    ImagePicker.CameraType.front,
    });

      if (!result.canceled && result.assets[0]) {
        await registerFace(adminToken, selectedUser.id, result.assets[0].uri);

        Alert.alert(
          '✓ Face Registered',
          `${selectedUser.username} has been registered successfully.`,
          [{
            text: 'Done',
            onPress: () => {
              closeModal();
              loadData(true);
            },
          }]
        );
      }
    } catch (e: any) {
      Alert.alert('Registration Error', e?.message ?? 'Failed to register face.');
    } finally {
      setRegistering(false);
    }
  };

  // ── Re-capture from main list ──────────────────────────
  const handleRecapture = (user: User) => {
    Alert.alert(
      'Re-register Face',
      `Replace ${user.username}'s existing face registration?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: () => doCapture(user) },
      ]
    );
  };

  const doCapture = async (user: User) => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Denied', 'Camera access is required.');
      return;
    }
    setCapturing(user.id);
    try {
      const result = await ImagePicker.launchCameraAsync({
      mediaTypes:    ['images'],
      allowsEditing: false,
      quality:       0.5,   // ← lower quality = smaller file = server won't crash processing it
      cameraType:    ImagePicker.CameraType.front,
    });
      if (!result.canceled && result.assets[0]) {
        await registerFace(adminToken, user.id, result.assets[0].uri);
        setUsers(prev => prev.map(u => u.id === user.id ? { ...u, photoStatus: true } : u));
        loadData(true);
        Alert.alert('✓ Updated', `${user.username}'s face has been re-registered.`);
      }
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Failed to register face.');
    } finally {
      setCapturing(null);
    }
  };

  // ── Registered user row ────────────────────────────────
  const renderUser = ({ item }: { item: User }) => (
    <View style={styles.userCard}>
      <View style={styles.userLeft}>
        <View style={[styles.avatarCircle, styles.avatarRegistered]}>
          <Text style={styles.avatarLetter}>{item.username.charAt(0).toUpperCase()}</Text>
        </View>
        <View style={styles.userInfo}>
          <Text style={styles.userName}>{item.username}</Text>
          <View style={styles.userMetaRow}>
            <Text style={styles.userRole}>{item.role}</Text>
            <View style={[styles.statusChip, styles.chipGreen]}>
              <Text style={[styles.chipText, styles.chipTextGreen]}>● Registered</Text>
            </View>
          </View>
        </View>
      </View>
      <TouchableOpacity
        style={[styles.recaptureBtn, capturing === item.id && styles.captureBtnBusy]}
        onPress={() => handleRecapture(item)}
        disabled={!!capturing}
      >
        {capturing === item.id
          ? <ActivityIndicator size="small" color="#22c55e" />
          : <Text style={styles.recaptureBtnText}>↺</Text>
        }
      </TouchableOpacity>
    </View>
  );

  // ── Modal user row ─────────────────────────────────────
  const renderModalUser = ({ item }: { item: User }) => {
    const isSelected   = selectedUser?.id === item.id;
    const isRegistered = item.photoStatus;
    return (
      <TouchableOpacity
        style={[
          styles.modalUserRow,
          isSelected    && styles.modalUserRowSelected,
          isRegistered  && styles.modalUserRowRegistered,
        ]}
        onPress={() => setSelectedUser(isSelected ? null : item)}
        activeOpacity={0.75}
        disabled={isRegistered}
      >
        <View style={[styles.modalAvatar, isSelected && styles.modalAvatarSelected]}>
          <Text style={[styles.modalAvatarLetter, isSelected && { color: '#fff' }]}>
            {item.username.charAt(0).toUpperCase()}
          </Text>
        </View>
        <View style={styles.modalUserInfo}>
          <Text style={[styles.modalUserName, isSelected && styles.modalUserNameSelected]}>
            {item.username}
          </Text>
          <View style={styles.modalUserMeta}>
            <Text style={styles.modalUserRole}>{item.role}</Text>
            <View style={[styles.statusChip, isRegistered ? styles.chipGreen : styles.chipGray]}>
              <Text style={[styles.chipText, isRegistered ? styles.chipTextGreen : styles.chipTextGray]}>
                {isRegistered ? '● Registered' : '○ Pending'}
              </Text>
            </View>
          </View>
        </View>
        {isSelected && !isRegistered && (
          <View style={styles.checkCircle}>
            <Text style={styles.checkMark}>✓</Text>
          </View>
        )}
        {isRegistered && (
          <Text style={styles.alreadyDone}>✓</Text>
        )}
      </TouchableOpacity>
    );
  };

  // ── Full-screen states ─────────────────────────────────
  if (loading) {
    return (
      <View style={styles.centeredScreen}>
        <StatusBar barStyle="dark-content" backgroundColor="#f5f5f5" translucent={false} />
        <ActivityIndicator size="large" color="#111" />
        <Text style={styles.loadingText}>Loading employees…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centeredScreen}>
        <StatusBar barStyle="dark-content" backgroundColor="#f5f5f5" translucent={false} />
        <Text style={styles.errorIcon}>⚠️</Text>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={() => loadData()}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Main UI ───────────────────────────────────────────
  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#f5f5f5" translucent={false} />

      <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
        <Text style={styles.backText}>← Back</Text>
      </TouchableOpacity>

      {/* Header card */}
      <View style={styles.headerCard}>
        {[80, 58, 38].map((r, i) => (
          <View key={i} pointerEvents="none" style={{
            position: 'absolute', top: -r, right: -r,
            width: r * 2, height: r * 2, borderRadius: r,
            borderWidth: 1,
            borderColor: `rgba(255,255,255,${0.06 + i * 0.04})`,
          }} />
        ))}
        <View style={styles.headerTop}>
          <View style={styles.adminIconWrap}>
            <Text style={styles.adminIconText}>🛡️</Text>
          </View>
          <View style={styles.headerTitleBlock}>
            <Text style={styles.headerTitle}>Admin Panel</Text>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>● ADMIN</Text>
            </View>
          </View>
          <TouchableOpacity style={styles.addUserBtn} onPress={openModal} activeOpacity={0.85}>
            <Text style={styles.addUserBtnText}>+ Add User</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.headerDivider} />

        <View style={styles.statsRow}>
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>TOTAL</Text>
            <Text style={styles.statValue}>{totalUsers}</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>REGISTERED</Text>
            <Text style={[styles.statValue, styles.statGreen]}>{registeredCount}</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>PENDING</Text>
            <Text style={[styles.statValue, styles.statAmber]}>{pendingCount}</Text>
          </View>
        </View>
      </View>

      {/* Section row */}
      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Registered Employees</Text>
        <Text style={styles.sectionSub}>{registeredCount} of {totalUsers}</Text>
      </View>

      {/* Registered list */}
      {registeredUsers.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyIcon}>👤</Text>
          <Text style={styles.emptyText}>No faces registered yet</Text>
          <Text style={styles.emptyHint}>Tap "+ Add User" to register employees</Text>
        </View>
      ) : (
        <FlatList
          data={registeredUsers}
          keyExtractor={item => item.id}
          renderItem={renderUser}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 20 }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        />
      )}

      {/* ── Add User Modal ── */}
      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={closeModal}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom + 16, 36) }]}>

            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Register Face</Text>
                <Text style={styles.modalSubtitle}>
                  {pendingCount > 0
                    ? `${pendingCount} employee${pendingCount > 1 ? 's' : ''} pending registration`
                    : 'All employees registered'}
                </Text>
              </View>
              <TouchableOpacity onPress={closeModal} style={styles.modalCloseBtn} disabled={registering}>
                <Text style={styles.modalCloseBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.modalDivider} />

            {modalLoading ? (
              <View style={styles.modalCentered}>
                <ActivityIndicator size="large" color="#111" />
                <Text style={styles.loadingText}>Fetching users…</Text>
              </View>
            ) : (
              <FlatList
                data={pendingUsers}
                keyExtractor={item => item.id}
                renderItem={renderModalUser}
                showsVerticalScrollIndicator={false}
                style={styles.modalList}
                contentContainerStyle={styles.modalListContent}
                ListEmptyComponent={
                  <View style={styles.modalCentered}>
                    <Text style={styles.modalEmptyText}>No users found.</Text>
                  </View>
                }
              />
            )}

            {/* Selected preview */}
            {selectedUser && !selectedUser.photoStatus && (
              <View style={styles.selectedPreview}>
                <View style={styles.selectedAvatar}>
                  <Text style={styles.selectedAvatarLetter}>
                    {selectedUser.username.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.selectedName}>{selectedUser.username}</Text>
                  <Text style={styles.selectedRole}>{selectedUser.role}</Text>
                </View>
                <Text style={{ fontSize: 20 }}>📷</Text>
              </View>
            )}

            {/* Register button */}
            <TouchableOpacity
              style={[
                styles.registerBtn,
                !selectedUser && styles.registerBtnDisabled,
                registering   && styles.registerBtnBusy,
              ]}
              onPress={handleRegister}
              disabled={!selectedUser || registering}
              activeOpacity={0.85}
            >
              {registering ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.registerBtnText}>
                  {selectedUser ? `📷  Capture & Register ${selectedUser.username}` : 'Select a user above'}
                </Text>
              )}
            </TouchableOpacity>

          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
    paddingHorizontal: 20,
    // paddingTop removed — handled via insets.top dynamically
  },
  centeredScreen: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#f5f5f5', paddingHorizontal: 32,
  },
  loadingText: { marginTop: 14, fontSize: 14, color: '#666' },
  errorIcon:   { fontSize: 40, marginBottom: 12 },
  errorText:   { fontSize: 14, color: '#c00', textAlign: 'center', marginBottom: 20 },
  retryBtn:    { backgroundColor: '#111', borderRadius: 10, paddingHorizontal: 24, paddingVertical: 12 },
  retryText:   { color: '#fff', fontWeight: '700', fontSize: 14 },

  backBtn:  { marginBottom: 18 },
  backText: { fontSize: 14, color: '#666', fontWeight: '500' },

  headerCard: {
    backgroundColor: '#111', borderRadius: 20,
    paddingHorizontal: 20, paddingTop: 18, paddingBottom: 16,
    marginBottom: 20, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22, shadowRadius: 20, elevation: 12,
  },
  headerTop:        { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 },
  adminIconWrap:    { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  adminIconText:    { fontSize: 22 },
  headerTitleBlock: { flex: 1 },
  headerTitle:      { fontSize: 16, fontWeight: '800', color: '#fff', marginBottom: 5 },
  badge:            { alignSelf: 'flex-start', backgroundColor: 'rgba(99,102,241,0.18)', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  badgeText:        { fontSize: 9, fontWeight: '700', color: '#818cf8', letterSpacing: 0.8 },
  headerDivider:    { height: 0.5, backgroundColor: 'rgba(255,255,255,0.1)', marginBottom: 14 },
  statsRow:         { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statItem:         { flex: 1, alignItems: 'center' },
  statDivider:      { width: 0.5, height: 32, backgroundColor: 'rgba(255,255,255,0.1)' },
  statLabel:        { fontSize: 9, fontWeight: '700', color: 'rgba(255,255,255,0.3)', letterSpacing: 1.2, marginBottom: 4 },
  statValue:        { fontSize: 22, fontWeight: '800', color: '#fff' },
  statGreen:        { color: '#22c55e' },
  statAmber:        { color: '#f59e0b' },

  addUserBtn:     { backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  addUserBtnText: { color: '#111', fontSize: 12, fontWeight: '800' },

  sectionRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#111' },
  sectionSub:   { fontSize: 12, color: '#aaa', fontWeight: '500' },

  listContent: { paddingBottom: 32 },

  emptyBox:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingBottom: 60 },
  emptyIcon: { fontSize: 48, marginBottom: 8 },
  emptyText: { fontSize: 16, fontWeight: '700', color: '#888' },
  emptyHint: { fontSize: 13, color: '#bbb' },

  userCard: {
    backgroundColor: '#fff', borderRadius: 16,
    paddingHorizontal: 16, paddingVertical: 14, marginBottom: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 8, elevation: 3,
  },
  userLeft:         { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  avatarCircle:     { width: 44, height: 44, borderRadius: 22, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  avatarRegistered: { backgroundColor: '#111', borderWidth: 2, borderColor: '#22c55e' },
  avatarLetter:     { fontSize: 18, fontWeight: '800', color: '#fff' },
  userInfo:         { flex: 1 },
  userName:         { fontSize: 14, fontWeight: '700', color: '#111', marginBottom: 5 },
  userMetaRow:      { flexDirection: 'row', alignItems: 'center', gap: 8 },
  userRole:         { fontSize: 11, color: '#aaa', fontWeight: '500' },

  statusChip:    { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  chipGreen:     { backgroundColor: 'rgba(34,197,94,0.12)' },
  chipGray:      { backgroundColor: 'rgba(0,0,0,0.05)' },
  chipText:      { fontSize: 10, fontWeight: '700', letterSpacing: 0.4 },
  chipTextGreen: { color: '#22c55e' },
  chipTextGray:  { color: '#bbb' },

  recaptureBtn:     { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(34,197,94,0.12)', alignItems: 'center', justifyContent: 'center' },
  recaptureBtnText: { color: '#22c55e', fontSize: 20, fontWeight: '800', lineHeight: 24 },
  captureBtnBusy:   { backgroundColor: '#f0f0f0' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet:   {
    backgroundColor: '#f5f5f5', borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingHorizontal: 20, paddingTop: 24, maxHeight: '88%',
    // paddingBottom applied dynamically with insets.bottom
  },
  modalHeader:       { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 },
  modalTitle:        { fontSize: 18, fontWeight: '800', color: '#111', marginBottom: 4 },
  modalSubtitle:     { fontSize: 12, color: '#888', fontWeight: '500' },
  modalCloseBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.07)', alignItems: 'center', justifyContent: 'center' },
  modalCloseBtnText: { fontSize: 12, color: '#555', fontWeight: '700' },
  modalDivider:      { height: 0.5, backgroundColor: 'rgba(0,0,0,0.08)', marginBottom: 12 },
  modalList:         { maxHeight: 340 },
  modalListContent:  { paddingBottom: 8 },
  modalCentered:     { paddingVertical: 40, alignItems: 'center', justifyContent: 'center' },
  modalEmptyText:    { color: '#aaa', fontSize: 14 },

  modalUserRow: {
    backgroundColor: '#fff', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04, shadowRadius: 4, elevation: 2,
  },
  modalUserRowSelected:   { backgroundColor: '#111', shadowOpacity: 0.18, elevation: 6 },
  modalUserRowRegistered: { opacity: 0.5 },

  modalAvatar:          { width: 40, height: 40, borderRadius: 20, backgroundColor: '#f0f0f0', alignItems: 'center', justifyContent: 'center' },
  modalAvatarSelected:  { backgroundColor: 'rgba(255,255,255,0.15)' },
  modalAvatarLetter:    { fontSize: 16, fontWeight: '800', color: '#111' },
  modalUserInfo:        { flex: 1 },
  modalUserName:        { fontSize: 14, fontWeight: '700', color: '#111', marginBottom: 4 },
  modalUserNameSelected:{ color: '#fff' },
  modalUserMeta:        { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalUserRole:        { fontSize: 11, color: '#aaa', fontWeight: '500' },
  alreadyDone:          { fontSize: 18, color: '#22c55e' },

  checkCircle: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#22c55e', alignItems: 'center', justifyContent: 'center' },
  checkMark:   { color: '#fff', fontSize: 12, fontWeight: '800' },

  selectedPreview: {
    backgroundColor: '#fff', borderRadius: 14,
    paddingHorizontal: 16, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginTop: 12, marginBottom: 12,
    borderWidth: 1.5, borderColor: 'rgba(34,197,94,0.3)',
  },
  selectedAvatar:       { width: 40, height: 40, borderRadius: 20, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  selectedAvatarLetter: { fontSize: 16, fontWeight: '800', color: '#fff' },
  selectedName:         { fontSize: 14, fontWeight: '700', color: '#111', marginBottom: 2 },
  selectedRole:         { fontSize: 11, color: '#aaa', fontWeight: '500' },

  registerBtn:         { backgroundColor: '#111', borderRadius: 14, paddingVertical: 16, alignItems: 'center', justifyContent: 'center' },
  registerBtnDisabled: { backgroundColor: '#ccc' },
  registerBtnBusy:     { backgroundColor: '#444' },
  registerBtnText:     { color: '#fff', fontSize: 14, fontWeight: '800' },
});