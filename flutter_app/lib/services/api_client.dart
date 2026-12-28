import 'dart:convert';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';

class ApiException implements Exception {
  final String message;
  final int statusCode;
  ApiException(this.message, [this.statusCode = 400]);

  @override
  String toString() => message;
}

class ApiClient {
  String? _idToken;
  String? _refreshToken;
  DateTime? _tokenExpiry;

  void setTokens({
    required String idToken,
    String? refreshToken,
    int expiresInSeconds = 3600,
  }) {
    _idToken = idToken;
    if (refreshToken != null && refreshToken.isNotEmpty) {
      _refreshToken = refreshToken;
    }
    _tokenExpiry = DateTime.now().add(Duration(seconds: expiresInSeconds - 60));
  }

  void clearTokens() {
    _idToken = null;
    _refreshToken = null;
    _tokenExpiry = null;
  }

  Future<String?> ensureValidToken() async {
    if (_idToken != null &&
        _tokenExpiry != null &&
        DateTime.now().isBefore(_tokenExpiry!)) {
      return _idToken;
    }
    if (_refreshToken == null || _refreshToken!.isEmpty) {
      return _idToken;
    }
    final res = await http.post(
      Uri.parse('https://securetoken.googleapis.com/v1/token?key=${AppConfig.firebaseApiKey}'),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: {
        'grant_type': 'refresh_token',
        'refresh_token': _refreshToken!,
      },
    );
    if (res.statusCode == 200) {
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      _idToken = data['id_token']?.toString();
      _refreshToken = data['refresh_token']?.toString() ?? _refreshToken;
      final exp = int.tryParse(data['expires_in']?.toString() ?? '3600') ?? 3600;
      _tokenExpiry = DateTime.now().add(Duration(seconds: exp - 60));
    }
    return _idToken;
  }

  Future<Map<String, dynamic>> firebaseSignIn(String email, String password) async {
    final res = await http.post(
      Uri.parse('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${AppConfig.firebaseApiKey}'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({
        'email': email.trim(),
        'password': password,
        'returnSecureToken': true,
      }),
    );
    final data = _decode(res);
    if (res.statusCode >= 400) {
      throw ApiException(_mapFirebaseAuthError(data), res.statusCode);
    }
    setTokens(
      idToken: data['idToken'].toString(),
      refreshToken: data['refreshToken']?.toString(),
      expiresInSeconds: int.tryParse(data['expiresIn']?.toString() ?? '3600') ?? 3600,
    );
    return data;
  }

  Future<Map<String, dynamic>> firebaseSignUp(String email, String password) async {
    final res = await http.post(
      Uri.parse('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${AppConfig.firebaseApiKey}'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({
        'email': email.trim(),
        'password': password,
        'returnSecureToken': true,
      }),
    );
    final data = _decode(res);
    if (res.statusCode >= 400) {
      throw ApiException(_mapFirebaseAuthError(data), res.statusCode);
    }
    setTokens(
      idToken: data['idToken'].toString(),
      refreshToken: data['refreshToken']?.toString(),
      expiresInSeconds: int.tryParse(data['expiresIn']?.toString() ?? '3600') ?? 3600,
    );
    return data;
  }

  String _mapFirebaseAuthError(Map<String, dynamic> data) {
    final msg = data['error']?['message']?.toString() ?? 'Authentication failed';
    if (msg.contains('INVALID_LOGIN_CREDENTIALS') || msg.contains('INVALID_PASSWORD')) {
      return 'Invalid email or password.';
    }
    if (msg.contains('EMAIL_EXISTS')) return 'An account with this email already exists.';
    if (msg.contains('WEAK_PASSWORD')) return 'Password must be at least 6 characters.';
    return msg;
  }

  Future<dynamic> request(
    String path, {
    String method = 'GET',
    Map<String, dynamic>? body,
    bool authRequired = true,
  }) async {
    final headers = <String, String>{'Content-Type': 'application/json'};
    if (authRequired) {
      final token = await ensureValidToken();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }

    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    late http.Response res;
    final encoded = body != null ? jsonEncode(body) : null;

    switch (method) {
      case 'POST':
        res = await http.post(uri, headers: headers, body: encoded);
        break;
      case 'PUT':
        res = await http.put(uri, headers: headers, body: encoded);
        break;
      case 'DELETE':
        res = await http.delete(uri, headers: headers, body: encoded);
        break;
      default:
        res = await http.get(uri, headers: headers);
    }

    final decoded = _decode(res);
    if (res.statusCode >= 400) {
      final msg = (decoded is Map && decoded['error'] != null)
          ? decoded['error'].toString()
          : 'Request failed (HTTP ${res.statusCode})';
      throw ApiException(msg, res.statusCode);
    }
    return decoded;
  }

  dynamic _decode(http.Response res) {
    if (res.body.isEmpty) return <String, dynamic>{};
    try {
      return jsonDecode(res.body);
    } catch (_) {
      return <String, dynamic>{'error': res.body};
    }
  }
}
