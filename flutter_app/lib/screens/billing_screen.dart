import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../utils/measurements.dart';

class _CartDraftItem {
  final InventoryItem product;
  final double quantitySold;
  final String saleUnit;
  final double deductedBaseQty;
  final double lineTotal;

  _CartDraftItem({
    required this.product,
    required this.quantitySold,
    required this.saleUnit,
    required this.deductedBaseQty,
    required this.lineTotal,
  });
}

class BillingScreen extends StatefulWidget {
  const BillingScreen({super.key});

  @override
  State<BillingScreen> createState() => _BillingScreenState();
}

class _BillingScreenState extends State<BillingScreen> {
  List<InventoryItem> _products = [];
  List<BillRecord> _bills = [];
  final List<_CartDraftItem> _cart = [];

  String? _selectedProductId;
  String _saleUnit = 'pcs';
  final _qtyCtrl = TextEditingController(text: '1');
  final _customerNameCtrl = TextEditingController();
  final _customerPhoneCtrl = TextEditingController();
  final _discountCtrl = TextEditingController(text: '0');

  String _paymentMethod = 'Cash';
  String _discountType = 'percent';
  double _taxPercent = 0;
  bool _loading = true;
  bool _submitting = false;

  static const _paymentMethods = ['Cash', 'UPI', 'Card', 'Credit'];
  static const _gstRates = [0.0, 5.0, 12.0, 18.0, 28.0];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _qtyCtrl.dispose();
    _customerNameCtrl.dispose();
    _customerPhoneCtrl.dispose();
    _discountCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = context.read<AppState>().api;
    try {
      final res = await Future.wait([
        api.request('/api/inventory'),
        api.request('/api/bills'),
      ]);
      final prods = (res[0] as List)
          .map((e) => InventoryItem.fromJson(Map<String, dynamic>.from(e as Map)))
          .where((p) => p.currentStock > 0)
          .toList();
      final billsMap = Map<String, dynamic>.from(res[1] as Map);
      final rawBills = (billsMap['bills'] as List?) ?? const [];
      final bills = rawBills
          .map((e) => BillRecord.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();

      if (mounted) {
        setState(() {
          _products = prods;
          _bills = bills;
          if (_selectedProductId == null && prods.isNotEmpty) {
            _selectedProductId = prods.first.id;
            _saleUnit = MeasurementHelper.normalize(prods.first.unit);
          } else if (prods.any((p) => p.id == _selectedProductId)) {
            final cur = prods.firstWhere((p) => p.id == _selectedProductId);
            final compat = MeasurementHelper.compatibleUnits(cur.unit);
            if (!compat.contains(_saleUnit)) {
              _saleUnit = MeasurementHelper.normalize(cur.unit);
            }
          } else if (prods.isNotEmpty) {
            _selectedProductId = prods.first.id;
            _saleUnit = MeasurementHelper.normalize(prods.first.unit);
          }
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
      SnackBar(
        content: Text(msg),
        backgroundColor: isError ? AppConfig.danger : AppConfig.success,
      ),
    );
  }

  void _addToCart() {
    if (_selectedProductId == null) return;
    final prod = _products.where((p) => p.id == _selectedProductId).firstOrNull;
    if (prod == null) return;

    final qty = double.tryParse(_qtyCtrl.text.trim()) ?? 0;
    if (qty <= 0) {
      _snack('Enter quantity > 0', isError: true);
      return;
    }

    final baseUnit = MeasurementHelper.normalize(prod.unit);
    final deducted = MeasurementHelper.convert(qty, _saleUnit, baseUnit);
    final alreadyUsed = _cart
        .where((c) => c.product.id == prod.id)
        .fold<double>(0, (acc, c) => acc + c.deductedBaseQty);

    if (alreadyUsed + deducted > prod.currentStock + 1e-6) {
      final left = (prod.currentStock - alreadyUsed).clamp(0, prod.currentStock);
      _snack(
        'Insufficient stock for ${prod.productName} (${MeasurementHelper.fmtQty(left.toDouble())} $baseUnit remaining)',
        isError: true,
      );
      return;
    }

    setState(() {
      _cart.add(_CartDraftItem(
        product: prod,
        quantitySold: qty,
        saleUnit: _saleUnit,
        deductedBaseQty: deducted,
        lineTotal: deducted * prod.unitPrice,
      ));
      _qtyCtrl.text = '1';
    });
  }

  double get _subtotal => _cart.fold(0, (acc, item) => acc + item.lineTotal);

  double get _discountAmount {
    final val = double.tryParse(_discountCtrl.text.trim()) ?? 0;
    if (val <= 0 || _subtotal <= 0) return 0;
    final raw = _discountType == 'percent' ? _subtotal * (val.clamp(0, 100) / 100) : val;
    return raw.clamp(0, _subtotal);
  }

  double get _taxAmount {
    final taxable = (_subtotal - _discountAmount).clamp(0, _subtotal);
    return taxable * (_taxPercent / 100);
  }

  double get _grandTotal => (_subtotal - _discountAmount + _taxAmount).clamp(0, double.infinity);

  Future<void> _submitBill() async {
    if (_cart.isEmpty) {
      _snack('Add at least one item to the bill', isError: true);
      return;
    }
    setState(() => _submitting = true);
    try {
      final res = await context.read<AppState>().api.request(
        '/api/bills',
        method: 'POST',
        body: {
          'customerName': _customerNameCtrl.text.trim().isEmpty
              ? 'Walk-in Customer'
              : _customerNameCtrl.text.trim(),
          'customerPhone': _customerPhoneCtrl.text.trim(),
          'paymentMethod': _paymentMethod,
          'discountType': _discountType,
          'discountValue': double.tryParse(_discountCtrl.text.trim()) ?? 0,
          'taxPercent': _taxPercent,
          'items': _cart
              .map((c) => {
                    'productId': c.product.id,
                    'quantitySold': c.quantitySold,
                    'saleUnit': c.saleUnit,
                  })
              .toList(),
        },
      ) as Map<String, dynamic>;

      final created = BillRecord.fromJson(Map<String, dynamic>.from(res['bill'] as Map));
      if (!mounted) return;
      setState(() {
        _cart.clear();
        _customerNameCtrl.clear();
        _customerPhoneCtrl.clear();
        _discountCtrl.text = '0';
      });
      _snack('Invoice ${created.invoiceNumber} created');
      await _load();
      if (mounted) _showInvoiceDialog(created);
    } catch (e) {
      if (mounted) _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _voidBill(BillRecord bill) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppConfig.bgCard,
        title: Text('Void ${bill.invoiceNumber}?'),
        content: const Text('Stock quantities from this invoice will be restored to inventory.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppConfig.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Void Invoice'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      await context.read<AppState>().api.request('/api/bills/${bill.id}', method: 'DELETE');
      _snack('${bill.invoiceNumber} voided & stock restored');
      await _load();
    } catch (e) {
      _snack(e.toString(), isError: true);
    }
  }

  void _showInvoiceDialog(BillRecord bill) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppConfig.bgCard,
        title: Row(
          children: [
            const Icon(Icons.receipt_long_rounded, color: AppConfig.primary),
            const SizedBox(width: 8),
            Expanded(child: Text(bill.invoiceNumber, overflow: TextOverflow.ellipsis)),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Customer: ${bill.customerName}', style: const TextStyle(fontWeight: FontWeight.w600)),
              if (bill.customerPhone.isNotEmpty)
                Text('Phone: ${bill.customerPhone}', style: const TextStyle(color: AppConfig.textSecondary)),
              Text('Payment: ${bill.paymentMethod} • Status: ${bill.status.toUpperCase()}',
                  style: const TextStyle(color: AppConfig.textSecondary, fontSize: 12)),
              const Divider(height: 20),
              ...bill.items.map((item) => Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(
                            '${item.productName} (${MeasurementHelper.fmtQty(item.quantitySold)} ${item.saleUnit})',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        Text('₹${item.lineTotal.toStringAsFixed(2)}'),
                      ],
                    ),
                  )),
              const Divider(height: 20),
              _totalRow('Subtotal', bill.subtotal),
              if (bill.discountAmount > 0) _totalRow('Discount', -bill.discountAmount),
              if (bill.taxAmount > 0) _totalRow('GST (${bill.taxPercent.toStringAsFixed(0)}%)', bill.taxAmount),
              const SizedBox(height: 6),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Grand Total', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                  Text(
                    '₹${bill.grandTotal.toStringAsFixed(2)}',
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: AppConfig.success),
                  ),
                ],
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }

  Widget _totalRow(String label, double value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(color: AppConfig.textSecondary)),
          Text('${value < 0 ? '-' : ''}₹${value.abs().toStringAsFixed(2)}'),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isAdmin = context.watch<AppState>().user?.isAdmin ?? false;
    final selectedProd = _products.where((p) => p.id == _selectedProductId).firstOrNull;
    final compatUnits = selectedProd != null
        ? MeasurementHelper.compatibleUnits(selectedProd.unit)
        : const ['pcs'];

    return Scaffold(
      appBar: AppBar(
        title: const Text('Billing & Invoices'),
        actions: [
          IconButton(icon: const Icon(Icons.refresh_rounded), onPressed: _loading ? null : _load),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Card(
                    color: AppConfig.bgCard,
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Create POS Bill',
                              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                          const SizedBox(height: 12),
                          if (_products.isEmpty)
                            const Text('No in-stock products available.',
                                style: TextStyle(color: AppConfig.textSecondary))
                          else ...[
                            DropdownButtonFormField<String>(
                              value: _products.any((p) => p.id == _selectedProductId)
                                  ? _selectedProductId
                                  : null,
                              isExpanded: true,
                              decoration: const InputDecoration(labelText: 'Product'),
                              items: _products
                                  .map((p) => DropdownMenuItem(
                                        value: p.id,
                                        child: Text(
                                          '${p.productName} (${MeasurementHelper.fmtQty(p.currentStock)} ${MeasurementHelper.normalize(p.unit)} • ₹${p.unitPrice.toStringAsFixed(2)})',
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ))
                                  .toList(),
                              onChanged: (v) {
                                final p = _products.firstWhere((e) => e.id == v);
                                setState(() {
                                  _selectedProductId = v;
                                  _saleUnit = MeasurementHelper.normalize(p.unit);
                                });
                              },
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  child: TextField(
                                    controller: _qtyCtrl,
                                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                    decoration: const InputDecoration(labelText: 'Quantity'),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: DropdownButtonFormField<String>(
                                    value: compatUnits.contains(_saleUnit) ? _saleUnit : compatUnits.first,
                                    decoration: const InputDecoration(labelText: 'Unit'),
                                    items: compatUnits
                                        .map((u) => DropdownMenuItem(value: u, child: Text(u)))
                                        .toList(),
                                    onChanged: (v) => setState(() => _saleUnit = v ?? 'pcs'),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                FilledButton.icon(
                                  onPressed: _addToCart,
                                  icon: const Icon(Icons.add_shopping_cart_rounded, size: 18),
                                  label: const Text('Add'),
                                ),
                              ],
                            ),
                          ],
                          if (_cart.isNotEmpty) ...[
                            const Divider(height: 24),
                            const Text('Cart Items', style: TextStyle(fontWeight: FontWeight.w600)),
                            const SizedBox(height: 6),
                            ..._cart.asMap().entries.map((entry) {
                              final idx = entry.key;
                              final item = entry.value;
                              return ListTile(
                                dense: true,
                                contentPadding: EdgeInsets.zero,
                                title: Text(item.product.productName),
                                subtitle: Text(
                                    '${MeasurementHelper.fmtQty(item.quantitySold)} ${item.saleUnit}'),
                                trailing: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text('₹${item.lineTotal.toStringAsFixed(2)}',
                                        style: const TextStyle(fontWeight: FontWeight.w600)),
                                    IconButton(
                                      icon: const Icon(Icons.close, size: 18, color: AppConfig.danger),
                                      onPressed: () => setState(() => _cart.removeAt(idx)),
                                    ),
                                  ],
                                ),
                              );
                            }),
                          ],
                          const Divider(height: 24),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _customerNameCtrl,
                                  decoration: const InputDecoration(labelText: 'Customer Name'),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: TextField(
                                  controller: _customerPhoneCtrl,
                                  keyboardType: TextInputType.phone,
                                  decoration: const InputDecoration(labelText: 'Phone (optional)'),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: DropdownButtonFormField<String>(
                                  value: _paymentMethod,
                                  decoration: const InputDecoration(labelText: 'Payment'),
                                  items: _paymentMethods
                                      .map((m) => DropdownMenuItem(value: m, child: Text(m)))
                                      .toList(),
                                  onChanged: (v) => setState(() => _paymentMethod = v ?? 'Cash'),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: DropdownButtonFormField<double>(
                                  value: _taxPercent,
                                  decoration: const InputDecoration(labelText: 'GST %'),
                                  items: _gstRates
                                      .map((r) => DropdownMenuItem(
                                            value: r,
                                            child: Text('${r.toStringAsFixed(0)}%'),
                                          ))
                                      .toList(),
                                  onChanged: (v) => setState(() => _taxPercent = v ?? 0),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: DropdownButtonFormField<String>(
                                  value: _discountType,
                                  decoration: const InputDecoration(labelText: 'Discount Type'),
                                  items: const [
                                    DropdownMenuItem(value: 'percent', child: Text('Percent (%)')),
                                    DropdownMenuItem(value: 'amount', child: Text('Flat (₹)')),
                                  ],
                                  onChanged: (v) => setState(() => _discountType = v ?? 'percent'),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: TextField(
                                  controller: _discountCtrl,
                                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                  decoration: const InputDecoration(labelText: 'Discount'),
                                  onChanged: (_) => setState(() {}),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          _totalRow('Subtotal', _subtotal),
                          if (_discountAmount > 0) _totalRow('Discount', -_discountAmount),
                          if (_taxAmount > 0) _totalRow('GST', _taxAmount),
                          const SizedBox(height: 6),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              const Text('Grand Total',
                                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                              Text('₹${_grandTotal.toStringAsFixed(2)}',
                                  style: const TextStyle(
                                      fontSize: 18,
                                      fontWeight: FontWeight.bold,
                                      color: AppConfig.success)),
                            ],
                          ),
                          const SizedBox(height: 14),
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton.icon(
                              onPressed: _submitting || _cart.isEmpty ? null : _submitBill,
                              icon: const Icon(Icons.receipt_rounded),
                              label: Text(_submitting ? 'Generating...' : 'Generate Invoice'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  const Text('Saved Invoices',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 8),
                  if (_bills.isEmpty)
                    const Card(
                      color: AppConfig.bgCard,
                      child: Padding(
                        padding: EdgeInsets.all(16),
                        child: Text('No invoices yet.',
                            style: TextStyle(color: AppConfig.textSecondary)),
                      ),
                    )
                  else
                    ..._bills.map((bill) => Card(
                          color: AppConfig.bgCard,
                          child: ListTile(
                            onTap: () => _showInvoiceDialog(bill),
                            title: Text('${bill.invoiceNumber} • ${bill.customerName}'),
                            subtitle: Text(
                                '${bill.paymentMethod} • ${bill.items.length} item(s) • ${bill.status.toUpperCase()}'),
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  '₹${bill.grandTotal.toStringAsFixed(2)}',
                                  style: TextStyle(
                                    fontWeight: FontWeight.bold,
                                    decoration: bill.isVoid ? TextDecoration.lineThrough : null,
                                    color: bill.isVoid ? AppConfig.danger : AppConfig.success,
                                  ),
                                ),
                                if (isAdmin && !bill.isVoid)
                                  IconButton(
                                    icon: const Icon(Icons.cancel_outlined, color: AppConfig.danger),
                                    tooltip: 'Void Invoice',
                                    onPressed: () => _voidBill(bill),
                                  ),
                              ],
                            ),
                          ),
                        )),
                ],
              ),
            ),
    );
  }
}
