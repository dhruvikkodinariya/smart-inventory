import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../utils/measurements.dart';

class InventoryScreen extends StatefulWidget {
  const InventoryScreen({super.key});

  @override
  State<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends State<InventoryScreen> {
  List<InventoryItem> _items = [];
  String _search = '';
  String _category = 'All';
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await context.read<AppState>().api.request('/api/inventory') as List;
      if (mounted) {
        setState(() {
          _items = res.map((e) => InventoryItem.fromJson(e as Map<String, dynamic>)).toList();
        });
      }
    } catch (e) {
      if (mounted) _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _snack(String msg, {bool isError = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: isError ? AppConfig.danger : AppConfig.success),
    );
  }

  Future<void> _openAddDialog() async {
    final nameCtrl = TextEditingController();
    final imageUrlCtrl = TextEditingController();
    final cpCtrl = TextEditingController();
    final upCtrl = TextEditingController();
    final stockCtrl = TextEditingController(text: '20');
    final reorderCtrl = TextEditingController(text: '5');
    String selectedCat = AppConfig.categories.first;
    String selectedUnit = 'kg';
    DateTime? expiryDate;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Add Product'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Product Name')),
                TextField(
                  controller: imageUrlCtrl,
                  decoration: const InputDecoration(labelText: 'Product Picture URL (https://...)'),
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  value: selectedCat,
                  items: AppConfig.categories
                      .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                      .toList(),
                  onChanged: (v) => setModalState(() => selectedCat = v ?? AppConfig.categories.first),
                  decoration: const InputDecoration(labelText: 'Category'),
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  value: selectedUnit,
                  items: MeasurementHelper.units.entries
                      .map((e) => DropdownMenuItem(value: e.key, child: Text(e.value.label)))
                      .toList(),
                  onChanged: (v) => setModalState(() => selectedUnit = v ?? 'pcs'),
                  decoration: const InputDecoration(labelText: 'Measurement Unit'),
                ),
                TextField(
                  controller: cpCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: 'Cost Price (₹ per $selectedUnit)'),
                ),
                TextField(
                  controller: upCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: 'Selling Price (₹ per $selectedUnit)'),
                ),
                TextField(
                  controller: stockCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: 'Initial Stock ($selectedUnit)'),
                ),
                TextField(
                  controller: reorderCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: 'Reorder Level ($selectedUnit)'),
                ),
                const SizedBox(height: 10),
                OutlinedButton.icon(
                  icon: const Icon(Icons.event),
                  label: Text(expiryDate == null
                      ? 'Pick Expiry Date (optional)'
                      : 'Expires: ${expiryDate!.toIso8601String().split('T').first}'),
                  onPressed: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: DateTime.now().add(const Duration(days: 30)),
                      firstDate: DateTime.now().subtract(const Duration(days: 365)),
                      lastDate: DateTime.now().add(const Duration(days: 3650)),
                    );
                    if (picked != null) setModalState(() => expiryDate = picked);
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (saved == true) {
      try {
        await context.read<AppState>().api.request('/api/products', method: 'POST', body: {
          'name': nameCtrl.text.trim(),
          'categoryName': selectedCat,
          'unit': selectedUnit,
          if (imageUrlCtrl.text.trim().isNotEmpty) 'imageUrl': imageUrlCtrl.text.trim(),
          'costPrice': double.tryParse(cpCtrl.text) ?? 0,
          'unitPrice': double.tryParse(upCtrl.text) ?? 0,
          'initialStock': double.tryParse(stockCtrl.text) ?? 0,
          'reorderLevel': double.tryParse(reorderCtrl.text) ?? 5,
          if (expiryDate != null) 'expiryDate': expiryDate!.toIso8601String(),
        });
        _snack('Product added');
        await _load();
      } catch (e) {
        _snack(e.toString(), isError: true);
      }
    }
  }

  Future<void> _updateStock(InventoryItem item) async {
    final stockCtrl = TextEditingController(text: MeasurementHelper.fmtQty(item.currentStock));
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Update Stock — ${item.productName}'),
        content: TextField(
          controller: stockCtrl,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: 'New Stock Quantity (${item.unit})'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Update')),
        ],
      ),
    );

    if (ok == true) {
      try {
        await context.read<AppState>().api.request('/api/inventory/${item.id}', method: 'PUT', body: {
          'currentStock': double.tryParse(stockCtrl.text) ?? item.currentStock,
        });
        _snack('Stock updated');
        await _load();
      } catch (e) {
        _snack(e.toString(), isError: true);
      }
    }
  }

  Widget _buildThumb(InventoryItem item) {
    final src = item.imageUrl.trim();
    if (src.startsWith('data:image/')) {
      final idx = src.indexOf('base64,');
      if (idx != -1) {
        try {
          final bytes = base64Decode(src.substring(idx + 7));
          return ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Image.memory(bytes, width: 42, height: 42, fit: BoxFit.cover),
          );
        } catch (_) {}
      }
    } else if (src.startsWith('https://')) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Image.network(src, width: 42, height: 42, fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => const Icon(Icons.inventory_2_outlined)),
      );
    }
    return Container(
      width: 42,
      height: 42,
      decoration: BoxDecoration(
        color: AppConfig.primary.withOpacity(0.15),
        borderRadius: BorderRadius.circular(8),
      ),
      child: const Icon(Icons.inventory_2_outlined, size: 20, color: AppConfig.primary),
    );
  }

  Future<void> _deleteProduct(InventoryItem item) async {
    try {
      await context.read<AppState>().api.request('/api/products/${item.id}', method: 'DELETE');
      _snack('Product deleted');
      await _load();
    } catch (e) {
      _snack(e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user!;
    final filtered = _items.where((i) {
      final matchesCat = _category == 'All' || i.categoryName == _category;
      final matchesSearch = i.productName.toLowerCase().contains(_search.toLowerCase());
      return matchesCat && matchesSearch;
    }).toList();

    return Scaffold(
      floatingActionButton: user.isManagerOrAdmin
          ? FloatingActionButton.extended(
              onPressed: _openAddDialog,
              icon: const Icon(Icons.add),
              label: const Text('Add Product'),
            )
          : null,
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text('Inventory', style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
            const SizedBox(height: 12),
            TextField(
              decoration: const InputDecoration(
                hintText: 'Search products...',
                prefixIcon: Icon(Icons.search),
                border: OutlineInputBorder(),
              ),
              onChanged: (v) => setState(() => _search = v),
            ),
            const SizedBox(height: 10),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: ['All', ...AppConfig.categories]
                    .map(
                      (c) => Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(c),
                          selected: _category == c,
                          onSelected: (_) => setState(() => _category = c),
                        ),
                      ),
                    )
                    .toList(),
              ),
            ),
            const SizedBox(height: 12),
            if (_loading)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else if (filtered.isEmpty)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No products found.')))
            else
              ...filtered.map((item) {
                final d = item.daysToExpiry;
                String expiryBadge = '';
                if (d != null) {
                  expiryBadge = d < 0 ? '⛔ Expired' : (d <= 7 ? '🔴 ${d}d left' : '📅 ${d}d');
                }
                return Card(
                  child: ListTile(
                    leading: _buildThumb(item),
                    title: Text(item.productName, style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(
                      '${item.categoryName} · ₹${item.unitPrice.toStringAsFixed(0)}/${item.unit} · Stock: ${MeasurementHelper.fmtQty(item.currentStock)} ${item.unit}'
                      '${expiryBadge.isNotEmpty ? ' · $expiryBadge' : ''}',
                    ),
                    trailing: Wrap(
                      spacing: 4,
                      children: [
                        if (user.isManagerOrAdmin)
                          IconButton(
                            tooltip: 'Update Stock',
                            icon: const Icon(Icons.edit_outlined),
                            onPressed: () => _updateStock(item),
                          ),
                        if (user.isAdmin)
                          IconButton(
                            tooltip: 'Delete',
                            icon: const Icon(Icons.delete_outline, color: AppConfig.danger),
                            onPressed: () => _deleteProduct(item),
                          ),
                      ],
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }
}
