import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../models/models.dart';
import '../services/api_client.dart';

class AppState extends ChangeNotifier {
  static const _storage = FlutterSecureStorage();
  static const _kUserKey = 'stocksense_user';
  static const _kRefreshKey = 'stocksense_refresh_token';
  static const _kIdTokenKey = 'stocksense_id_token';

  final ApiClient api = ApiClient();
  AppUser? user;
  bool initializing = true;

  AppState() {
    restoreSession();
  }

  Future<void> restoreSession() async {
    try {
      final rawUser = await _storage.read(key: _kUserKey);
      final refresh = await _storage.read(key: _kRefreshKey);
      final idToken = await _storage.read(key: _kIdTokenKey);
      if (rawUser != null && idToken != null) {
        api.setTokens(idToken: idToken, refreshToken: refresh, expiresInSeconds: 60);
        await api.ensureValidToken();
        user = AppUser.fromAuthPayload(jsonDecode(rawUser) as Map<String, dynamic>);
      }
    } catch (_) {
      user = null;
    } finally {
      initializing = false;
      notifyListeners();
    }
  }

  Future<void> login(String email, String password) async {
    final fb = await api.firebaseSignIn(email, password);
    final resp = await api.request(
      '/api/auth/login',
      method: 'POST',
      body: {'idToken': fb['idToken'], 'password': password},
      authRequired: false,
    ) as Map<String, dynamic>;

    user = AppUser.fromAuthPayload(resp);
    await _persistSession(fb['idToken'].toString(), fb['refreshToken']?.toString());
    notifyListeners();
  }

  Future<Map<String, dynamic>> sendResetOtp(String email) async {
    final resp = await api.request(
      '/api/auth/forgot-password/send-otp',
      method: 'POST',
      body: {'email': email.trim()},
      authRequired: false,
    );
    return Map<String, dynamic>.from(resp as Map);
  }

  Future<void> resetPassword(String email, String otp, String newPassword) async {
    await api.request(
      '/api/auth/forgot-password/reset',
      method: 'POST',
      body: {'email': email.trim(), 'otp': otp.trim(), 'newPassword': newPassword},
      authRequired: false,
    );
  }

  Future<Map<String, dynamic>> sendOtp(String email, String name) async {
    final resp = await api.request(
      '/api/auth/send-otp',
      method: 'POST',
      body: {'email': email.trim(), 'name': name.trim()},
      authRequired: false,
    );
    return Map<String, dynamic>.from(resp as Map);
  }

  Future<void> verifyOtp(String email, String otp) async {
    await api.request(
      '/api/auth/verify-otp',
      method: 'POST',
      body: {'email': email.trim(), 'otp': otp.trim()},
      authRequired: false,
    );
  }

  Future<AppUser> register({
    required String name,
    required String email,
    required String password,
    required String role,
    String? adminCode,
    String? businessName,
    String? joinCode,
  }) async {
    Map<String, dynamic> fb;
    try {
      fb = await api.firebaseSignUp(email, password);
    } on ApiException catch (e) {
      if (e.message.contains('already exists')) {
        fb = await api.firebaseSignIn(email, password);
      } else {
        rethrow;
      }
    }
    final resp = await api.request(
      '/api/auth/register',
      method: 'POST',
      body: {
        'idToken': fb['idToken'],
        'name': name.trim(),
        'email': email.trim(),
        'password': password,
        'role': role,
        if (role == 'Admin') 'adminCode': adminCode?.trim(),
        if (role == 'Admin') 'businessName': businessName?.trim(),
        if (role == 'Manager') 'joinCode': joinCode?.trim(),
      },
      authRequired: false,
    ) as Map<String, dynamic>;

    user = AppUser.fromAuthPayload(resp);
    await _persistSession(fb['idToken'].toString(), fb['refreshToken']?.toString());
    notifyListeners();
    return user!;
  }

  Future<void> _persistSession(String idToken, String? refreshToken) async {
    if (user != null) {
      await _storage.write(key: _kUserKey, value: jsonEncode(user!.toJson()));
    }
    await _storage.write(key: _kIdTokenKey, value: idToken);
    if (refreshToken != null) {
      await _storage.write(key: _kRefreshKey, value: refreshToken);
    }
  }

  Future<void> logout() async {
    api.clearTokens();
    user = null;
    await _storage.deleteAll();
    notifyListeners();
  }
}
