import 'package:flutter/material.dart';

class AppConfig {
  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://stocksense-smart-inventory.netlify.app',
  );

  // Public Firebase Web API key (matches public/js/firebase-client-config.js)
  static const String firebaseApiKey = String.fromEnvironment(
    'FIREBASE_API_KEY',
    defaultValue: 'AIzaSyDxeqwshUxWc2nJ08EwVCJ49wLcaRva7mQ',
  );

  static const Color bgMain = Color(0xFF0A0E1A);
  static const Color bgCard = Color(0xFF111827);
  static const Color bgSurface = Color(0xFF1E293B);
  static const Color primary = Color(0xFF6366F1);
  static const Color accent = Color(0xFF8B5CF6);
  static const Color success = Color(0xFF10B981);
  static const Color warning = Color(0xFFF59E0B);
  static const Color danger = Color(0xFFEF4444);
  static const Color textPrimary = Color(0xFFF1F5F9);
  static const Color textSecondary = Color(0xFF94A3B8);

  static const List<String> categories = [
    'Food & Beverage',
    'Pharmaceuticals & Healthcare',
    'Personal Care & Cosmetics',
  ];
}
