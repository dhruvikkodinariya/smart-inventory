DateTime? parseFirestoreDate(dynamic raw) {
  if (raw == null) return null;
  if (raw is int) return DateTime.fromMillisecondsSinceEpoch(raw);
  if (raw is String) return DateTime.tryParse(raw);
  if (raw is Map) {
    final sec = raw['_seconds'] ?? raw['seconds'];
    if (sec is num) {
      return DateTime.fromMillisecondsSinceEpoch((sec * 1000).round());
    }
  }
  return null;
}

class AppUser {
  final String uid;
  final String name;
  final String email;
  final String role;
  final String businessId;
  final String businessName;
  final String? joinCode;

  AppUser({
    required this.uid,
    required this.name,
    required this.email,
    required this.role,
    required this.businessId,
    required this.businessName,
    this.joinCode,
  });

  bool get isAdmin => role == 'Admin';
  bool get isManagerOrAdmin => role == 'Admin' || role == 'Manager';

  factory AppUser.fromAuthPayload(Map<String, dynamic> json) {
    final u = (json['user'] as Map<String, dynamic>?) ?? json;
    return AppUser(
      uid: (u['uid'] ?? '').toString(),
      name: (u['name'] ?? 'User').toString(),
      email: (u['email'] ?? '').toString(),
      role: (u['role'] ?? 'Manager').toString(),
      businessId: (json['businessId'] ?? u['businessId'] ?? '').toString(),
      businessName: (json['businessName'] ?? '').toString(),
      joinCode: json['joinCode']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'user': {
          'uid': uid,
          'name': name,
          'email': email,
          'role': role,
          'businessId': businessId,
        },
        'businessId': businessId,
        'businessName': businessName,
        'joinCode': joinCode,
      };
}

class InventoryItem {
  final String id;
  final String productId;
  final String productName;
  final String categoryName;
  final String unit;
  final String imageUrl;
  final String batchNumber;
  final double currentStock;
  final double reorderLevel;
  final double unitPrice;
  final double costPrice;
  final DateTime? expiryDate;
  final DateTime? lastSaleAt;

  InventoryItem({
    required this.id,
    required this.productId,
    required this.productName,
    required this.categoryName,
    required this.unit,
    required this.imageUrl,
    required this.batchNumber,
    required this.currentStock,
    required this.reorderLevel,
    required this.unitPrice,
    required this.costPrice,
    this.expiryDate,
    this.lastSaleAt,
  });

  int? get daysToExpiry {
    if (expiryDate == null) return null;
    return expiryDate!.difference(DateTime.now()).inDays;
  }

  bool get isLowStock => currentStock > 0 && currentStock <= reorderLevel;
  bool get isOutOfStock => currentStock <= 0;

  factory InventoryItem.fromJson(Map<String, dynamic> json) {
    return InventoryItem(
      id: (json['id'] ?? json['productId'] ?? '').toString(),
      productId: (json['productId'] ?? json['id'] ?? '').toString(),
      productName: (json['productName'] ?? json['name'] ?? 'Unknown').toString(),
      categoryName: (json['categoryName'] ?? 'Uncategorized').toString(),
      unit: (json['unit'] ?? 'pcs').toString(),
      imageUrl: (json['imageUrl'] ?? '').toString(),
      batchNumber: (json['batchNumber'] ?? 'BATCH-1').toString(),
      currentStock: (json['currentStock'] as num?)?.toDouble() ?? 0,
      reorderLevel: (json['reorderLevel'] as num?)?.toDouble() ?? 10,
      unitPrice: (json['unitPrice'] as num?)?.toDouble() ?? 0,
      costPrice: (json['costPrice'] as num?)?.toDouble() ?? 0,
      expiryDate: parseFirestoreDate(json['expiryDate']),
      lastSaleAt: parseFirestoreDate(json['lastSaleAt']),
    );
  }
}

class SaleRecord {
  final String id;
  final String productName;
  final String categoryName;
  final double quantitySold;
  final String saleUnit;
  final double unitPrice;
  final double totalAmount;
  final String soldByName;
  final DateTime? transactionDate;

  SaleRecord({
    required this.id,
    required this.productName,
    required this.categoryName,
    required this.quantitySold,
    required this.saleUnit,
    required this.unitPrice,
    required this.totalAmount,
    required this.soldByName,
    this.transactionDate,
  });

  factory SaleRecord.fromJson(Map<String, dynamic> json) {
    return SaleRecord(
      id: (json['id'] ?? '').toString(),
      productName: (json['productName'] ?? 'Unknown').toString(),
      categoryName: (json['categoryName'] ?? '—').toString(),
      quantitySold: (json['quantitySold'] as num?)?.toDouble() ?? 0,
      saleUnit: (json['saleUnit'] ?? json['baseUnit'] ?? 'pcs').toString(),
      unitPrice: (json['unitPrice'] as num?)?.toDouble() ?? 0,
      totalAmount: (json['totalAmount'] as num?)?.toDouble() ?? 0,
      soldByName: (json['soldByName'] ?? '').toString(),
      transactionDate: parseFirestoreDate(json['transactionDate']),
    );
  }
}

class SmartAlert {
  final String id;
  final String severity;
  final String icon;
  final String title;
  final String message;
  final String category;
  final int stock;

  SmartAlert({
    required this.id,
    required this.severity,
    required this.icon,
    required this.title,
    required this.message,
    required this.category,
    required this.stock,
  });

  factory SmartAlert.fromJson(Map<String, dynamic> json) {
    return SmartAlert(
      id: (json['id'] ?? '').toString(),
      severity: (json['severity'] ?? 'info').toString(),
      icon: (json['icon'] ?? '🔔').toString(),
      title: (json['title'] ?? 'Alert').toString(),
      message: (json['message'] ?? '').toString(),
      category: (json['category'] ?? '—').toString(),
      stock: (json['stock'] as num?)?.toInt() ?? 0,
    );
  }
}

class NoticeItem {
  final String id;
  final String title;
  final String body;
  final bool pinned;
  final String postedBy;
  final String postedByRole;
  final DateTime? createdAt;

  NoticeItem({
    required this.id,
    required this.title,
    required this.body,
    required this.pinned,
    required this.postedBy,
    required this.postedByRole,
    this.createdAt,
  });

  factory NoticeItem.fromJson(Map<String, dynamic> json) {
    return NoticeItem(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? '').toString(),
      body: (json['body'] ?? '').toString(),
      pinned: json['pinned'] == true,
      postedBy: (json['postedBy'] ?? 'Admin').toString(),
      postedByRole: (json['postedByRole'] ?? 'Admin').toString(),
      createdAt: parseFirestoreDate(json['createdAt']),
    );
  }
}

class AuditLogEntry {
  final String id;
  final String action;
  final String actorName;
  final String actorEmail;
  final String actorRole;
  final Map<String, dynamic> details;
  final DateTime? createdAt;

  AuditLogEntry({
    required this.id,
    required this.action,
    required this.actorName,
    required this.actorEmail,
    required this.actorRole,
    required this.details,
    this.createdAt,
  });

  factory AuditLogEntry.fromJson(Map<String, dynamic> json) {
    return AuditLogEntry(
      id: (json['id'] ?? '').toString(),
      action: (json['action'] ?? '').toString(),
      actorName: (json['actorName'] ?? '').toString(),
      actorEmail: (json['actorEmail'] ?? '').toString(),
      actorRole: (json['actorRole'] ?? '').toString(),
      details: (json['details'] as Map<String, dynamic>?) ?? {},
      createdAt: parseFirestoreDate(json['createdAt']),
    );
  }
}
