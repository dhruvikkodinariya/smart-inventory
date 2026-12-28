import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class AnalyticsReportsScreen extends StatefulWidget {
  const AnalyticsReportsScreen({super.key});

  @override
  State<AnalyticsReportsScreen> createState() => _AnalyticsReportsScreenState();
}

class _AnalyticsReportsScreenState extends State<AnalyticsReportsScreen> {
  List<InventoryItem> _deadStock = [];
  List<InventoryItem> _lowStock = [];
  List<NoticeItem> _notices = [];
  List<AuditLogEntry> _auditLogs = [];
  Map<String, dynamic> _reportSummary = {};
  String _range = 'month';
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final state = context.read<AppState>();
    final api = state.api;
    try {
      final futures = <Future<dynamic>>[
        api.request('/api/analytics/dead-stock'),
        api.request('/api/analytics/low-stock'),
        api.request('/api/reports/sales?range=$_range'),
        api.request('/api/notices'),
      ];
      if (state.user!.isAdmin) {
        futures.add(api.request('/api/audit-logs?limit=40'));
      }

      final res = await Future.wait(futures);
      final deadMap = Map<String, dynamic>.from(res[0] as Map);
      final lowMap = Map<String, dynamic>.from(res[1] as Map);
      final repMap = Map<String, dynamic>.from(res[2] as Map);
      final noticeMap = Map<String, dynamic>.from(res[3] as Map);
      final auditList = state.user!.isAdmin && res.length > 4
          ? ((res[4] as Map)['logs'] as List? ?? [])
              .map((e) => AuditLogEntry.fromJson(e as Map<String, dynamic>))
              .toList()
          : <AuditLogEntry>[];

      if (mounted) {
        setState(() {
          _deadStock = (deadMap['deadStock'] as List? ?? [])
              .map((e) => InventoryItem.fromJson(e as Map<String, dynamic>))
              .toList();
          _lowStock = (lowMap['lowStock'] as List? ?? [])
              .map((e) => InventoryItem.fromJson(e as Map<String, dynamic>))
              .toList();
          _reportSummary = repMap;
          _notices = (noticeMap['notices'] as List? ?? [])
              .map((e) => NoticeItem.fromJson(e as Map<String, dynamic>))
              .toList();
          _auditLogs = auditList;
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: AppConfig.danger),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _postNoticeDialog() async {
    final titleCtrl = TextEditingController();
    final bodyCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Post Notice'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: titleCtrl, decoration: const InputDecoration(labelText: 'Title')),
            const SizedBox(height: 8),
            TextField(controller: bodyCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Message')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Post')),
        ],
      ),
    );
    if (ok == true) {
      await context.read<AppState>().api.request('/api/notices', method: 'POST', body: {
        'title': titleCtrl.text.trim(),
        'body': bodyCtrl.text.trim(),
      });
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user!;
    final tabs = [
      const Tab(text: 'Analytics'),
      const Tab(text: 'Reports'),
      const Tab(text: 'Notices'),
      if (user.isAdmin) const Tab(text: 'Audit Log'),
    ];

    return DefaultTabController(
      length: tabs.length,
      child: Column(
        children: [
          TabBar(tabs: tabs, isScrollable: true),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : TabBarView(
                    children: [
                      // 1. Dead & Low Stock
                      RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          padding: const EdgeInsets.all(16),
                          children: [
                            Text('Dead Stock (${_deadStock.length})',
                                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                            const SizedBox(height: 8),
                            if (_deadStock.isEmpty)
                              const Card(child: ListTile(title: Text('No dead stock found!')))
                            else
                              ..._deadStock.map((i) => Card(
                                    child: ListTile(
                                      title: Text(i.productName),
                                      subtitle: Text('${i.categoryName} · Stock: ${i.currentStock}'),
                                    ),
                                  )),
                            const SizedBox(height: 16),
                            Text('Low Stock (${_lowStock.length})',
                                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                            const SizedBox(height: 8),
                            if (_lowStock.isEmpty)
                              const Card(child: ListTile(title: Text('No low stock items.')))
                            else
                              ..._lowStock.map((i) => Card(
                                    child: ListTile(
                                      title: Text(i.productName),
                                      subtitle: Text('Stock: ${i.currentStock} / Reorder: ${i.reorderLevel}'),
                                    ),
                                  )),
                          ],
                        ),
                      ),
                      // 2. Sales Reports
                      RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          padding: const EdgeInsets.all(16),
                          children: [
                            DropdownButtonFormField<String>(
                              value: _range,
                              decoration: const InputDecoration(labelText: 'Date Range', border: OutlineInputBorder()),
                              items: const [
                                DropdownMenuItem(value: 'today', child: Text('Today')),
                                DropdownMenuItem(value: 'week', child: Text('Last 7 Days')),
                                DropdownMenuItem(value: 'month', child: Text('This Month')),
                                DropdownMenuItem(value: 'quarter', child: Text('Last 3 Months')),
                                DropdownMenuItem(value: 'year', child: Text('This Year')),
                              ],
                              onChanged: (v) {
                                if (v != null) {
                                  setState(() => _range = v);
                                  _load();
                                }
                              },
                            ),
                            const SizedBox(height: 14),
                            Card(
                              child: ListTile(
                                title: const Text('Total Revenue'),
                                trailing: Text('₹${_reportSummary['totalRevenue'] ?? 0}',
                                    style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: AppConfig.success)),
                              ),
                            ),
                            Card(
                              child: ListTile(
                                title: const Text('Units Sold'),
                                trailing: Text('${_reportSummary['totalUnitsSold'] ?? 0}',
                                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                              ),
                            ),
                            Card(
                              child: ListTile(
                                title: const Text('Transactions'),
                                trailing: Text('${_reportSummary['totalTransactions'] ?? 0}',
                                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                              ),
                            ),
                          ],
                        ),
                      ),
                      // 3. Notices
                      RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          padding: const EdgeInsets.all(16),
                          children: [
                            if (user.isManagerOrAdmin)
                              Align(
                                alignment: Alignment.centerRight,
                                child: FilledButton.icon(
                                  onPressed: _postNoticeDialog,
                                  icon: const Icon(Icons.add),
                                  label: const Text('Post Notice'),
                                ),
                              ),
                            const SizedBox(height: 8),
                            if (_notices.isEmpty)
                              const Card(child: ListTile(title: Text('No notices yet.')))
                            else
                              ..._notices.map((n) => Card(
                                    child: ListTile(
                                      title: Text(n.title, style: const TextStyle(fontWeight: FontWeight.bold)),
                                      subtitle: Text('${n.body}\n— ${n.postedBy} (${n.postedByRole})'),
                                      isThreeLine: true,
                                    ),
                                  )),
                          ],
                        ),
                      ),
                      // 4. Admin Audit Logs
                      if (user.isAdmin)
                        RefreshIndicator(
                          onRefresh: _load,
                          child: ListView(
                            padding: const EdgeInsets.all(16),
                            children: [
                              const Text('🔒 Immutable Database Audit Log',
                                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                              const SizedBox(height: 8),
                              if (_auditLogs.isEmpty)
                                const Card(child: ListTile(title: Text('No audit logs recorded yet.')))
                              else
                                ..._auditLogs.map((l) {
                                  final ts = l.createdAt != null
                                      ? DateFormat('dd MMM, HH:mm').format(l.createdAt!.toLocal())
                                      : '—';
                                  return Card(
                                    child: ListTile(
                                      title: Text(l.action, style: const TextStyle(fontWeight: FontWeight.bold)),
                                      subtitle: Text('${l.actorName} (${l.actorRole}) · $ts'),
                                    ),
                                  );
                                }),
                            ],
                          ),
                        ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}
