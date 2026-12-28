import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  bool _loading = true;
  Map<String, dynamic> _summary = {};
  List<String> _catLabels = [];
  List<double> _catValues = [];
  List<SmartAlert> _alerts = [];

  static const _chartColors = [
    AppConfig.primary,
    AppConfig.accent,
    AppConfig.success,
    AppConfig.warning,
    AppConfig.danger,
  ];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = context.read<AppState>().api;
    try {
      final res = await Future.wait([
        api.request('/api/analytics/summary'),
        api.request('/api/analytics/by-category'),
        api.request('/api/notifications'),
      ]);
      final sum = Map<String, dynamic>.from(res[0] as Map);
      final byCat = Map<String, dynamic>.from(res[1] as Map);
      final notifs = Map<String, dynamic>.from(res[2] as Map);

      if (mounted) {
        setState(() {
          _summary = sum;
          _catLabels = (byCat['categories'] as List? ?? []).map((e) => e.toString()).toList();
          _catValues = (byCat['values'] as List? ?? []).map((e) => (e as num).toDouble()).toList();
          _alerts = (notifs['alerts'] as List? ?? [])
              .map((e) => SmartAlert.fromJson(e as Map<String, dynamic>))
              .toList();
        });
      }
    } catch (e) {
      if (mounted) _showSnack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _showSnack(String msg, {bool isError = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: isError ? AppConfig.danger : AppConfig.success),
    );
  }

  Future<void> _seedDemoData() async {
    try {
      await context.read<AppState>().api.request('/api/seed', method: 'POST');
      _showSnack('Demo data seeded across 3 categories!');
      await _load();
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    }
  }

  Future<void> _sendAlertEmail() async {
    try {
      final res = await context.read<AppState>().api.request('/api/notifications/send-email', method: 'POST')
          as Map<String, dynamic>;
      _showSnack((res['message'] ?? 'Alert email triggered').toString(), isError: res['testMode'] == true);
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user!;
    final width = MediaQuery.of(context).size.width;
    final cols = width >= 950 ? 4 : 2;

    final kpis = [
      ('Total Products', '${_summary['totalProducts'] ?? 0}', AppConfig.primary),
      ('Inventory Value', '₹${(_summary['totalInventoryValue'] ?? 0)}', AppConfig.success),
      ('Dead Stock Locked', '₹${(_summary['capitalLockedInDeadStock'] ?? 0)}', AppConfig.danger),
      ('Low Stock Items', '${_summary['lowStockCount'] ?? 0}', AppConfig.warning),
    ];

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 8,
            children: [
              const Text('Dashboard', style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
              Wrap(
                spacing: 8,
                children: [
                  OutlinedButton.icon(
                    icon: const Icon(Icons.email_outlined, size: 18),
                    label: Text('Email Alerts (${_alerts.length})'),
                    onPressed: _sendAlertEmail,
                  ),
                  if (user.isAdmin)
                    FilledButton.icon(
                      icon: const Icon(Icons.auto_awesome, size: 18),
                      label: const Text('Seed Demo'),
                      onPressed: _seedDemoData,
                    ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 16),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else ...[
            GridView.count(
              crossAxisCount: cols,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: width >= 950 ? 2.1 : 1.7,
              children: kpis
                  .map(
                    (k) => Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: AppConfig.bgCard,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: k.$3.withOpacity(0.3)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(k.$1, style: const TextStyle(fontSize: 12, color: AppConfig.textSecondary)),
                          const SizedBox(height: 6),
                          Text(k.$2, style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: k.$3)),
                        ],
                      ),
                    ),
                  )
                  .toList(),
            ),
            const SizedBox(height: 18),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: AppConfig.bgCard,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: Colors.white10),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Inventory Value by Category',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 14),
                  if (_catValues.isEmpty)
                    const Padding(
                      padding: EdgeInsets.all(24),
                      child: Center(child: Text('No category data yet.')),
                    )
                  else
                    SizedBox(
                      height: 220,
                      child: Row(
                        children: [
                          Expanded(
                            child: PieChart(
                              PieChartData(
                                centerSpaceRadius: 42,
                                sectionsSpace: 2,
                                sections: List.generate(_catValues.length, (i) {
                                  final color = _chartColors[i % _chartColors.length];
                                  return PieChartSectionData(
                                    value: _catValues[i],
                                    color: color,
                                    radius: 52,
                                    showTitle: false,
                                  );
                                }),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: List.generate(_catLabels.length, (i) {
                                final color = _chartColors[i % _chartColors.length];
                                return Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 4),
                                  child: Row(
                                    children: [
                                      Container(width: 10, height: 10, color: color),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: Text(
                                          '${_catLabels[i]} (₹${_catValues[i].round()})',
                                          style: const TextStyle(fontSize: 12),
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                    ],
                                  ),
                                );
                              }),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            const Text('🔔 Active Smart Alerts', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            if (_alerts.isEmpty)
              const Card(child: ListTile(title: Text('No active alerts. All good!')))
            else
              ..._alerts.take(15).map(
                    (a) => Card(
                      child: ListTile(
                        leading: Text(a.icon, style: const TextStyle(fontSize: 22)),
                        title: Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Text(a.message),
                        trailing: Text('${a.stock}u', style: const TextStyle(color: AppConfig.textSecondary)),
                      ),
                    ),
                  ),
          ],
        ],
      ),
    );
  }
}
