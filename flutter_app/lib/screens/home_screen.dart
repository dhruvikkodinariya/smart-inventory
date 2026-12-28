import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<InventoryItem> _items = [];
  List<NoticeItem> _notices = [];
  String _query = '';
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = context.read<AppState>().api;
    try {
      final results = await Future.wait([
        api.request('/api/inventory'),
        api.request('/api/notices'),
      ]);
      final invList = (results[0] as List).map((e) => InventoryItem.fromJson(e as Map<String, dynamic>)).toList();
      final noticeList = ((results[1] as Map)['notices'] as List? ?? [])
          .map((e) => NoticeItem.fromJson(e as Map<String, dynamic>))
          .toList();
      if (mounted) {
        setState(() {
          _items = invList;
          _notices = noticeList;
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user!;
    final filtered = _items
        .where((i) => i.productName.toLowerCase().contains(_query.toLowerCase()) ||
            i.categoryName.toLowerCase().contains(_query.toLowerCase()))
        .take(12)
        .toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [AppConfig.primary.withOpacity(0.22), AppConfig.accent.withOpacity(0.1)],
              ),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppConfig.primary.withOpacity(0.3)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Welcome back, ${user.name}',
                    style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                const SizedBox(height: 6),
                Text('${user.businessName} · Role: ${user.role}',
                    style: const TextStyle(color: AppConfig.textSecondary)),
                if (user.isAdmin && user.joinCode != null) ...[
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Chip(label: Text('Team Join Code: ${user.joinCode}')),
                      TextButton.icon(
                        icon: const Icon(Icons.copy_rounded, size: 16),
                        label: const Text('Copy'),
                        onPressed: () {
                          Clipboard.setData(ClipboardData(text: user.joinCode!));
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(content: Text('Join code copied')),
                          );
                        },
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 18),
          if (_notices.isNotEmpty) ...[
            const Text('📌 Team Notices', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            ..._notices.take(3).map(
                  (n) => Card(
                    child: ListTile(
                      leading: Icon(n.pinned ? Icons.push_pin_rounded : Icons.campaign_rounded,
                          color: AppConfig.primary),
                      title: Text(n.title),
                      subtitle: Text(n.body, maxLines: 2, overflow: TextOverflow.ellipsis),
                    ),
                  ),
                ),
            const SizedBox(height: 16),
          ],
          const Text('🔎 Quick Stock Lookup', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          TextField(
            decoration: const InputDecoration(
              hintText: 'Search product or category...',
              prefixIcon: Icon(Icons.search),
              border: OutlineInputBorder(),
            ),
            onChanged: (v) => setState(() => _query = v),
          ),
          const SizedBox(height: 10),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (filtered.isEmpty)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: Text('No matching products found.')),
            )
          else
            ...filtered.map(
              (item) => Card(
                child: ListTile(
                  title: Text(item.productName, style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text('${item.categoryName} · ₹${item.unitPrice.toStringAsFixed(0)}/${item.unit}'),
                  trailing: Chip(
                    label: Text('${item.currentStock} ${item.unit}'),
                    backgroundColor: item.isOutOfStock
                        ? AppConfig.danger.withOpacity(0.2)
                        : item.isLowStock
                            ? AppConfig.warning.withOpacity(0.2)
                            : AppConfig.success.withOpacity(0.2),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
