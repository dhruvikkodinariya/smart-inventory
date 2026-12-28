import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../state/app_state.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  bool _isLogin = true;
  bool _loading = false;
  bool _otpSent = false;
  bool _otpVerified = false;
  String _role = 'Admin';

  final _emailCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();
  final _adminCodeCtrl = TextEditingController();
  final _bizNameCtrl = TextEditingController();
  final _joinCodeCtrl = TextEditingController();

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    _nameCtrl.dispose();
    _otpCtrl.dispose();
    _adminCodeCtrl.dispose();
    _bizNameCtrl.dispose();
    _joinCodeCtrl.dispose();
    super.dispose();
  }

  void _snack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: isError ? AppConfig.danger : AppConfig.success,
      ),
    );
  }

  Future<void> _submitLogin() async {
    setState(() => _loading = true);
    try {
      await context.read<AppState>().login(_emailCtrl.text, _passCtrl.text);
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _sendOtp() async {
    setState(() => _loading = true);
    try {
      final res = await context.read<AppState>().sendOtp(_emailCtrl.text, _nameCtrl.text);
      setState(() => _otpSent = true);
      if (res['testMode'] == true && res['previewUrl'] != null) {
        _snack('Test Mode OTP preview: ${res['previewUrl']}');
      } else {
        _snack('OTP sent to ${_emailCtrl.text.trim()}!');
      }
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _verifyOtp() async {
    setState(() => _loading = true);
    try {
      await context.read<AppState>().verifyOtp(_emailCtrl.text, _otpCtrl.text);
      setState(() => _otpVerified = true);
      _snack('Email verified! Complete registration below.');
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _submitRegister() async {
    if (!_otpVerified) {
      _snack('Please verify your email via OTP first.', isError: true);
      return;
    }
    setState(() => _loading = true);
    try {
      final user = await context.read<AppState>().register(
            name: _nameCtrl.text,
            email: _emailCtrl.text,
            password: _passCtrl.text,
            role: _role,
            adminCode: _adminCodeCtrl.text,
            businessName: _bizNameCtrl.text,
            joinCode: _joinCodeCtrl.text,
          );
      if (user.joinCode != null && user.joinCode!.isNotEmpty) {
        _snack('Business created! Join Code: ${user.joinCode}');
      }
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isWide = MediaQuery.of(context).size.width >= 820;

    final formCard = Container(
      constraints: const BoxConstraints(maxWidth: 440),
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: AppConfig.bgCard,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppConfig.primary.withOpacity(0.25)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  gradient: const LinearGradient(colors: [AppConfig.primary, AppConfig.accent]),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(Icons.bar_chart_rounded, color: Colors.white),
              ),
              const SizedBox(width: 12),
              const Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('StockSense', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                  Text('Smart Inventory System', style: TextStyle(fontSize: 12, color: AppConfig.textSecondary)),
                ],
              ),
            ],
          ),
          const SizedBox(height: 20),
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(value: true, label: Text('Login')),
              ButtonSegment(value: false, label: Text('Register')),
            ],
            selected: {_isLogin},
            onSelectionChanged: (s) => setState(() => _isLogin = s.first),
          ),
          const SizedBox(height: 18),
          if (!_isLogin) ...[
            TextField(
              controller: _nameCtrl,
              decoration: const InputDecoration(labelText: 'Full Name', border: OutlineInputBorder()),
            ),
            const SizedBox(height: 12),
          ],
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _emailCtrl,
                  readOnly: !_isLogin && _otpVerified,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder()),
                ),
              ),
              if (!_isLogin && !_otpVerified) ...[
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: _loading ? null : _sendOtp,
                  child: Text(_otpSent ? 'Resend' : 'Send OTP'),
                ),
              ],
            ],
          ),
          if (!_isLogin && _otpSent && !_otpVerified) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _otpCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: '6-Digit OTP', border: OutlineInputBorder()),
                  ),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: _loading ? null : _verifyOtp,
                  child: const Text('Verify'),
                ),
              ],
            ),
          ],
          if (_isLogin || _otpVerified) ...[
            const SizedBox(height: 12),
            TextField(
              controller: _passCtrl,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Password', border: OutlineInputBorder()),
            ),
          ],
          if (!_isLogin && _otpVerified) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              value: _role,
              decoration: const InputDecoration(labelText: 'Role', border: OutlineInputBorder()),
              items: const [
                DropdownMenuItem(value: 'Admin', child: Text('Admin (Create Business)')),
                DropdownMenuItem(value: 'Manager', child: Text('Manager (Join Business)')),
              ],
              onChanged: (v) => setState(() => _role = v ?? 'Admin'),
            ),
            const SizedBox(height: 12),
            if (_role == 'Admin') ...[
              TextField(
                controller: _bizNameCtrl,
                decoration: const InputDecoration(labelText: 'Business Name', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _adminCodeCtrl,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Admin Secret Code', border: OutlineInputBorder()),
              ),
            ] else ...[
              TextField(
                controller: _joinCodeCtrl,
                textCapitalization: TextCapitalization.characters,
                decoration: const InputDecoration(labelText: 'Business Join Code', border: OutlineInputBorder()),
              ),
            ],
          ],
          const SizedBox(height: 18),
          FilledButton(
            onPressed: _loading ? null : (_isLogin ? _submitLogin : _submitRegister),
            style: FilledButton.styleFrom(
              backgroundColor: AppConfig.primary,
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
            child: _loading
                ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : Text(_isLogin ? 'Sign In' : 'Create Account'),
          ),
        ],
      ),
    );

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: isWide
                ? Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.all(32),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Text(
                                'Inventory Intelligence\nfor Every Device',
                                style: TextStyle(fontSize: 34, fontWeight: FontWeight.bold, height: 1.2),
                              ),
                              const SizedBox(height: 14),
                              const Text(
                                'Real-time stock tracking, expiry alerts, dead stock detection, and verified multi-tenant database security.',
                                style: TextStyle(fontSize: 15, color: AppConfig.textSecondary, height: 1.5),
                              ),
                            ],
                          ),
                        ),
                      ),
                      formCard,
                    ],
                  )
                : formCard,
          ),
        ),
      ),
    );
  }
}
