import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../state/app_state.dart';
import 'home_screen.dart';
import 'dashboard_screen.dart';
import 'inventory_screen.dart';
import 'sales_screen.dart';
import 'billing_screen.dart';
import 'analytics_reports_screen.dart';

class ShellScreen extends StatefulWidget {
  const ShellScreen({super.key});

  @override
  State<ShellScreen> createState() => _ShellScreenState();
}

class _ShellScreenState extends State<ShellScreen> {
  int _index = 0;

  static const _pages = <Widget>[
    HomeScreen(),
    DashboardScreen(),
    InventoryScreen(),
    SalesScreen(),
    BillingScreen(),
    AnalyticsReportsScreen(),
  ];

  static const _destinations = <(String label, IconData icon)>[
    ('Home', Icons.home_rounded),
    ('Dashboard', Icons.dashboard_rounded),
    ('Inventory', Icons.inventory_2_rounded),
    ('Log Sale', Icons.point_of_sale_rounded),
    ('Billing', Icons.receipt_long_rounded),
    ('Insights', Icons.analytics_rounded),
  ];

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final user = state.user!;
    final isDesktopOrTablet = MediaQuery.of(context).size.width >= 800;

    final appBar = AppBar(
      backgroundColor: AppConfig.bgCard,
      title: Row(
        children: [
          const Text('Stock', style: TextStyle(fontWeight: FontWeight.bold)),
          const Text('Sense', style: TextStyle(fontWeight: FontWeight.bold, color: AppConfig.primary)),
          const SizedBox(width: 10),
          if (user.businessName.isNotEmpty)
            Flexible(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: AppConfig.primary.withOpacity(0.15),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: AppConfig.primary.withOpacity(0.35)),
                ),
                child: Text(
                  user.businessName,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, color: AppConfig.primary, fontWeight: FontWeight.w600),
                ),
              ),
            ),
        ],
      ),
      actions: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Center(
            child: Text('${user.name} (${user.role})',
                style: const TextStyle(fontSize: 12, color: AppConfig.textSecondary)),
          ),
        ),
        IconButton(
          tooltip: 'Logout',
          icon: const Icon(Icons.logout_rounded),
          onPressed: () => state.logout(),
        ),
      ],
    );

    if (isDesktopOrTablet) {
      return Scaffold(
        appBar: appBar,
        body: Row(
          children: [
            NavigationRail(
              backgroundColor: AppConfig.bgCard,
              selectedIndex: _index,
              onDestinationSelected: (i) => setState(() => _index = i),
              labelType: NavigationRailLabelType.all,
              destinations: _destinations
                  .map((d) => NavigationRailDestination(icon: Icon(d.$2), label: Text(d.$1)))
                  .toList(),
            ),
            const VerticalDivider(width: 1, thickness: 1),
            Expanded(child: _pages[_index]),
          ],
        ),
      );
    }

    return Scaffold(
      appBar: appBar,
      body: _pages[_index],
      bottomNavigationBar: NavigationBar(
        backgroundColor: AppConfig.bgCard,
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() => _index = i),
        destinations: _destinations
            .map((d) => NavigationDestination(icon: Icon(d.$2), label: d.$1))
            .toList(),
      ),
    );
  }
}
