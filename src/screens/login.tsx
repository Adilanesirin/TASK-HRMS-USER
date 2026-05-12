import React, { useState, useRef, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  Animated,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  ActivityIndicator,
  Image,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width } = Dimensions.get('window');

export default function LoginScreen({ navigation }: { navigation: any }) {
  const insets = useSafeAreaInsets();

  const [clientId, setClientId] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(30)).current;

  useEffect(() => {
    AsyncStorage.getItem('session').then(val => {
      if (val) {
        const { username, token, refresh } = JSON.parse(val);
        navigation.navigate('Punch', { username, token, refresh });
      }
    });
  }, []);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 600,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 600,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  const handleLogin = async () => {
    if (!clientId || !username || !password) return;
    setLoading(true);
    setLoginError(null);

    try {
      const response = await fetch('https://hrms.imcbs.com/api/login/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, username, password }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data?.message ?? data?.detail ?? 'Invalid credentials');
      }
      await AsyncStorage.setItem('session', JSON.stringify({
        username,
        token: data.access,
        refresh: data.refresh,
        clientId,
      }));
      navigation.navigate('Punch', { username, token: data.access, refresh: data.refresh });
    } catch (e: any) {
      setLoginError(e?.message ?? 'Login failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const isReady = clientId.length > 0 && username.length > 0 && password.length > 0;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'android' ? -64 : 0}
    >
      <StatusBar
        barStyle="dark-content"
        backgroundColor="#f2f2f2"
        translucent={false}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 32,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Brand */}
        <View style={styles.topBrand}>
          <View style={styles.logoRow}>
            <Image
              source={require('../../assets/Trellisco logo-home.png')}
              style={{ width: 70, height: 70, resizeMode: 'contain' }}
            />
            <Text style={[styles.centerBrandName, { fontSize: 25, marginLeft: -10 }]}>
              TRELLISCO
            </Text>
          </View>
          <Text style={[styles.brandSubheading, { marginTop: -10 }]}>
            {'  '}Effortless Attendance, Anytime, precision Anywhere{'\n'}Your Trusted Corporate companion
          </Text>
        </View>

        {/* Card */}
        <Animated.View
          style={[
            styles.card,
            { opacity: fadeAnim, transform: [{ translateY: slideAnim }], marginTop: 20 },
          ]}
        >
          {/* Card Header */}
          <View style={styles.cardHeader}>
            <Text style={styles.signInTitle}>Sign In</Text>
            <Text style={styles.signInSub}>Access your corporate portal</Text>
          </View>

          {/* Form */}
          <View style={styles.form}>

            {/* CLIENT ID */}
            <View style={styles.fieldBlock}>
              <Text style={styles.label}>CLIENT ID</Text>
              <View style={[styles.inputBox, focusedField === 'clientId' && styles.inputBoxFocused]}>
                <TextInput
                  style={styles.input}
                  placeholder="Enter your client identifier"
                  placeholderTextColor="#c0c0c0"
                  value={clientId}
                  onChangeText={setClientId}
                  onFocus={() => setFocusedField('clientId')}
                  onBlur={() => setFocusedField(null)}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>

            {/* USERNAME */}
            <View style={styles.fieldBlock}>
              <Text style={styles.label}>USERNAME</Text>
              <View style={[styles.inputBox, focusedField === 'username' && styles.inputBoxFocused]}>
                <TextInput
                  style={styles.input}
                  placeholder="Your account username"
                  placeholderTextColor="#c0c0c0"
                  value={username}
                  onChangeText={setUsername}
                  onFocus={() => setFocusedField('username')}
                  onBlur={() => setFocusedField(null)}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>

            {/* PASSWORD */}
            <View style={styles.fieldBlock}>
              <Text style={styles.label}>PASSWORD</Text>
              <View style={[styles.inputBox, focusedField === 'password' && styles.inputBoxFocused]}>
                <TextInput
                  style={styles.input}
                  placeholder="••••••••"
                  placeholderTextColor="#c0c0c0"
                  value={password}
                  onChangeText={setPassword}
                  onFocus={() => setFocusedField('password')}
                  onBlur={() => setFocusedField(null)}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                  <Text style={styles.showBtn}>{showPassword ? 'HIDE' : 'SHOW'}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Error */}
            {loginError ? (
              <Text style={styles.errorText}>{loginError}</Text>
            ) : null}

            {/* SIGN IN button */}
            <TouchableOpacity
              style={[styles.signInBtn, (!isReady || loading) && styles.signInBtnDisabled]}
              onPress={handleLogin}
              disabled={!isReady || loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.signInBtnText}>SIGN IN</Text>
              )}
            </TouchableOpacity>

            {/* Forgot Password */}
            <TouchableOpacity style={styles.forgotRow}>
              <Text style={styles.forgotText}>FORGOT PASSWORD?</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>

        {/* Footer — now flows naturally below card instead of being position:absolute */}
        <View style={styles.footer}>
          <Text style={styles.footerCopy}>
            © 2026 Powered by{' '}
            <Text style={{ fontWeight: '800', color: '#111' }}>IMCBS LLP.</Text>
          </Text>
          <View style={styles.footerLinks}>
            <Text style={styles.footerLink}>PRIVACY</Text>
            <Text style={styles.footerDivider}>  </Text>
            <Text style={styles.footerLink}>TERMS</Text>
            <Text style={styles.footerDivider}>  </Text>
            <Text style={styles.footerLink}>CONTACT</Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}


const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f2f2f2',
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  topBrand: {
    alignItems: 'center',
    marginBottom: 16,
    width: '100%',
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
  },
  centerBrandName: {
    fontSize: 18,
    fontWeight: '900',
    color: '#111',
    letterSpacing: 2,
  },
  brandSubheading: {
    fontSize: 12,
    color: '#888',
    letterSpacing: 0.5,
    marginTop: 4,
    textAlign: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 8,
  },
  cardHeader: {
    paddingHorizontal: 32,
    paddingTop: 36,
    paddingBottom: 8,
  },
  signInTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#111',
    marginBottom: 6,
  },
  signInSub: {
    fontSize: 13,
    color: '#888',
    marginBottom: 4,
  },
  form: {
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 32,
  },
  fieldBlock: {
    marginBottom: 18,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: '#111',
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#e0e0e0',
    borderRadius: 6,
    paddingHorizontal: 14,
    height: 50,
    backgroundColor: '#fff',
  },
  inputBoxFocused: {
    borderColor: '#111',
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: '#111',
    fontWeight: '400',
    paddingVertical: 0,
    paddingHorizontal: 0,
    includeFontPadding: false,
  },
  showBtn: {
    fontSize: 11,
    fontWeight: '700',
    color: '#aaa',
    letterSpacing: 1,
    paddingLeft: 8,
  },
  errorText: {
    fontSize: 12,
    color: '#e53e3e',
    marginBottom: 12,
  },
  signInBtn: {
    backgroundColor: '#111',
    borderRadius: 6,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 20,
  },
  signInBtnDisabled: {
    backgroundColor: '#333',
    opacity: 0.7,
  },
  signInBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2.5,
  },
  forgotRow: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  forgotText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#888',
    letterSpacing: 1.5,
  },
  footer: {
    alignItems: 'center',
    marginTop: 24,
    paddingBottom: 8,
  },
  footerCopy: {
    fontSize: 11,
    color: '#666666',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  footerLinks: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  footerLink: {
    fontSize: 10,
    color: '#aaa',
    fontWeight: '600',
    letterSpacing: 0.8,
  },
  footerDivider: {
    color: '#ddd',
  },
});